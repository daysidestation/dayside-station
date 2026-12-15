/**
 * Files of a program series:
 *
 *   series.yml             identity and calendar
 *   program.yml            the one authored document (+ program.digest sidecar)
 *   history.yml            held meetings and aliases of retired plan ids
 *   plans/occ-<date>.yml   the list written for one meeting date
 *   journal/<yyyy-mm>.ndjson  one line per applied command
 *
 * One installed process owns writes; callers take the series lane
 * (`withSeriesLane`) around read-modify-write sequences.
 */
import path from 'node:path';
import { createHash } from 'node:crypto';
import yaml from 'js-yaml';
import {
  appendTextFile,
  deleteDir,
  deleteFileStrict,
  dirExists,
  ensureDir,
  fileExists,
  getStats,
  readDirectory,
  renameFile,
  readBinaryFromPath,
  readTextFromPath,
  saveYamlToPathAtomic,
  writeBinaryAtomic,
  writeFileAtomic,
} from '#system/utils/FileIO.mjs';
import { validateProgram, validateSeriesV2, validateWrittenPlan } from '../domain/programContract.mjs';
import { sharedAgendaWriteLanes } from './AgendaWriteLanes.mjs';
import { OccurrenceId } from '../domain/ids.mjs';

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const YAML_FILE = '.yml';
const JOURNAL_FILE = /^\d{4}-\d\d\.ndjson$/;
const DEFAULT_JOURNAL_LIMIT = 50;
const BACKUPS = '_backups';
const BACKUP_NAME = /^pre-(program|rollback)-\d{4}-\d\d-\d\d(\.\d+)?$/;
const RECEIPT = 'receipt.yml';

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function safe(value) {
  if (typeof value !== 'string' || !SAFE_ID.test(value) || value === '..') {
    throw fail('invalid_id', 'Invalid path identity');
  }
  return value;
}

function sha256(text) {
  return `sha256:${createHash('sha256').update(text).digest('hex')}`;
}

/** sha256 of a document's content, independent of key order and YAML layout. */
function contentSha(document) {
  const sorted = (value) => {
    if (Array.isArray(value)) {
      return value.map(sorted);
    }
    if (value && typeof value === 'object') {
      const keys = Object.keys(value).sort();
      return Object.fromEntries(keys.map((key) => [key, sorted(value[key])]));
    }
    return value;
  };
  return sha256(JSON.stringify(sorted(document)));
}

function readText(file) {
  try {
    return readTextFromPath(file);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

function parseYaml(raw) {
  try {
    return yaml.load(raw);
  } catch {
    throw fail('invalid_document', 'Unreadable document');
  }
}

function listNames(directory) {
  try {
    return readDirectory(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }
}

function monthOf(instant) {
  return new Date(instant).toISOString().slice(0, 7);
}

function previousMonth(month) {
  const [year, number] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, number - 2, 1));
  return date.toISOString().slice(0, 7);
}

function parseJournalLines(raw) {
  if (!raw) {
    return [];
  }
  const entries = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) {
      continue;
    }
    try {
      entries.push(JSON.parse(line));
    } catch {
      // A torn last line from a crash mid-append is skipped, never fatal.
    }
  }
  return entries;
}

function entryTouchesDate(entry, date) {
  if (entry.target?.date === date) {
    return true;
  }
  return Array.isArray(entry.dates) && entry.dates.includes(date);
}

/** `name` in `folder`, or `name` with .1, .2 ... before its extension when taken: never overwrite. */
function freeName(folder, name) {
  const extension = path.extname(name);
  const stem = name.slice(0, -extension.length);
  let candidate = path.join(folder, name);
  for (let suffix = 1; fileExists(candidate); suffix += 1) {
    candidate = path.join(folder, `${stem}.${suffix}${extension}`);
  }
  return candidate;
}

function bytesSha(buffer) {
  return `sha256:${createHash('sha256').update(buffer).digest('hex')}`;
}

/**
 * Every file and folder under `root`, as '/'-separated paths relative to it,
 * leaving out the top-level folders named in `skip`.
 */
function walkTree(root, skip = []) {
  const files = [];
  const directories = [];
  const visit = (folder, prefix) => {
    let entries;
    try {
      entries = readDirectory(folder, { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT') {
        return;
      }
      throw error;
    }
    for (const entry of entries) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (!prefix && skip.includes(entry.name)) {
        continue;
      }
      if (entry.isDirectory()) {
        directories.push(relative);
        visit(path.join(folder, entry.name), relative);
      } else if (entry.isFile()) {
        files.push(relative);
      }
    }
  };
  visit(root, '');
  return { files: files.sort(), directories: directories.sort() };
}

/** The op ids a journal entry records: its own, or those a gap entry lists. */
function entryOpIds(entry) {
  if (entry.op_ids) {
    return entry.op_ids;
  }
  return entry.op_id ? [entry.op_id] : [];
}

export class YamlProgramStore {
  constructor({ pathForHousehold, lanes = sharedAgendaWriteLanes, assertWritable = () => {} }) {
    // Per series: { ops: op id -> journal month, files: month -> size and mtime }.
    // Built on first use and kept current by appendJournal. On a miss, months
    // whose file changed since (another writer) are read again before answering.
    this.journalIndex = new Map();
    if (typeof pathForHousehold !== 'function') {
      throw new Error('pathForHousehold required');
    }
    this.pathForHousehold = pathForHousehold;
    this.lanes = lanes;
    this.assertWritable = assertWritable;
  }

  /* ---------- paths and lane ---------- */

  seriesDir({ householdId, seriesId }) {
    const householdDir = this.pathForHousehold(safe(householdId));
    return path.join(householdDir, 'agendas', 'series', safe(seriesId));
  }

  file(ids, ...parts) {
    return path.join(this.seriesDir(ids), ...parts);
  }

  /** Same key as the plan repository, so both writers share one lane per series. */
  laneKey({ householdId, seriesId }) {
    return JSON.stringify([safe(householdId), safe(seriesId)]);
  }

  withSeriesLane(ids, fn) {
    return this.lanes.withSeriesLane(this.laneKey(ids), fn);
  }

  checkOwner(document, { householdId, seriesId }) {
    if (document?.household_id !== householdId || document?.series_id !== seriesId) {
      throw fail('invalid_document', 'Document belongs to another series');
    }
  }

  /* ---------- series ---------- */

  /** The ids of every series folder of a household. */
  async listSeriesIds({ householdId }) {
    const root = path.join(this.pathForHousehold(safe(householdId)), 'agendas', 'series');
    let entries;
    try {
      entries = readDirectory(root, { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT') {
        return [];
      }
      throw error;
    }
    return entries
      .filter((entry) => entry.isDirectory() && SAFE_ID.test(entry.name))
      .map((entry) => entry.name)
      .sort();
  }

  /** A v2 series is validated; any other schema is returned as read, for the caller to refuse. */
  async readSeries(ids) {
    const raw = readText(this.file(ids, 'series.yml'));
    if (raw === null) {
      return null;
    }
    const document = parseYaml(raw);
    if (document?.schema === 'agenda-series/v2') {
      if (!validateSeriesV2(document).valid) {
        throw fail('invalid_document', 'Invalid series');
      }
      this.checkOwner(document, ids);
    }
    return { document, digest: sha256(raw) };
  }

  /**
   * Write a v2 series document. Only for finishing a meeting-day change the
   * program already records; callers hold the series lane. Other series
   * writes go through the series repository, which checks the ETag.
   */
  async writeSeries({ householdId, seriesId, document }) {
    const ids = { householdId, seriesId };
    this.assertWritable(ids);
    if (document?.schema !== 'agenda-series/v2' || !validateSeriesV2(document).valid) {
      throw fail('invalid_document', 'Invalid series');
    }
    this.checkOwner(document, ids);
    saveYamlToPathAtomic(this.file(ids, 'series.yml'), document, { durable: true });
  }

  /* ---------- program ---------- */

  async readProgram(ids) {
    const raw = readText(this.file(ids, 'program.yml'));
    if (raw === null) {
      return null;
    }
    const document = parseYaml(raw);
    if (!validateProgram(document).valid) {
      throw fail('invalid_document', 'Invalid program');
    }
    this.checkOwner(document, ids);
    return { document, digest: sha256(raw) };
  }

  async writeProgram({ householdId, seriesId, document }) {
    const ids = { householdId, seriesId };
    this.assertWritable(ids);
    const validation = validateProgram(document);
    if (!validation.valid) {
      throw Object.assign(fail('invalid_document', 'Invalid program'), { errors: validation.errors });
    }
    this.checkOwner(document, ids);
    const file = this.file(ids, 'program.yml');
    // program.digest names the bytes this store last wrote. Before the program
    // is replaced it also names the content about to be written ("pending"),
    // so a crash on either side of the program write never reads as a hand edit.
    const recorded = readText(this.file(ids, 'program.digest'));
    const current = recorded?.split('\n')[0] ?? '';
    this.recordDigest(ids, `${current}\npending ${contentSha(document)}\n`);
    this.saveProgramFile(file, document);
    const digest = sha256(readTextFromPath(file));
    this.recordDigest(ids, `${digest}\n`);
    return { digest };
  }

  saveProgramFile(file, document) {
    saveYamlToPathAtomic(file, document, { durable: true });
  }

  recordDigest(ids, text) {
    writeFileAtomic(this.file(ids, 'program.digest'), text);
  }

  /** True when program.yml is not the file this store last wrote (or was writing). */
  async externalWrite(ids) {
    const raw = readText(this.file(ids, 'program.yml'));
    if (raw === null) {
      return false;
    }
    const recorded = readText(this.file(ids, 'program.digest'));
    if (recorded === null) {
      return true;
    }
    const [bytes, pendingLine] = recorded.trim().split('\n');
    if (bytes === sha256(raw)) {
      return false;
    }
    const pending = pendingLine?.startsWith('pending ') ? pendingLine.slice('pending '.length) : null;
    if (!pending) {
      return true;
    }
    try {
      return contentSha(yaml.load(raw)) !== pending;
    } catch {
      return true;
    }
  }

  /* ---------- journal ---------- */

  async appendJournal({ householdId, seriesId, entries }) {
    const ids = { householdId, seriesId };
    this.assertWritable(ids);
    const byMonth = new Map();
    for (const entry of entries) {
      const month = monthOf(entry.at);
      const lines = byMonth.get(month) || [];
      lines.push(JSON.stringify(entry));
      byMonth.set(month, lines);
    }
    for (const [month, lines] of byMonth) {
      const file = this.file(ids, 'journal', `${month}.ndjson`);
      appendTextFile(file, `${lines.join('\n')}\n`, { durable: true });
    }
    const index = this.journalIndex.get(this.laneKey(ids));
    if (index) {
      for (const entry of entries) {
        for (const opId of entryOpIds(entry)) {
          index.ops.set(opId, monthOf(entry.at));
        }
      }
      for (const month of byMonth.keys()) {
        index.files.set(month, this.journalSignature(ids, month));
      }
    }
  }

  journalSignature(ids, month) {
    const stats = getStats(this.file(ids, 'journal', `${month}.ndjson`));
    return stats ? `${stats.size}:${stats.mtimeMs}` : null;
  }

  journalMonths(ids) {
    return listNames(this.file(ids, 'journal'))
      .filter((name) => JOURNAL_FILE.test(name))
      .map((name) => name.slice(0, 7))
      .sort();
  }

  /** Read again every journal month whose file changed since it was indexed. */
  refreshJournalIndex(ids, index) {
    for (const month of this.journalMonths(ids)) {
      const signature = this.journalSignature(ids, month);
      if (index.files.get(month) === signature) {
        continue;
      }
      for (const entry of this.readJournalMonth(ids, month)) {
        for (const opId of entryOpIds(entry)) {
          index.ops.set(opId, month);
        }
      }
      index.files.set(month, signature);
    }
  }

  /** The journal month of an op id, or null; checks for outside appends before saying no. */
  journalMonthOf(ids, opId) {
    const index = this.journalOps(ids);
    if (!index.ops.has(opId)) {
      this.refreshJournalIndex(ids, index);
    }
    return index.ops.get(opId) ?? null;
  }

  /** Drop what this store remembers of a series (its journal index), e.g. once its folder was purged. */
  forgetSeries(ids) {
    this.journalIndex.delete(this.laneKey(ids));
  }

  /** The journal index of a series, built from every month the first time it is asked for. */
  journalOps(ids) {
    const key = this.laneKey(ids);
    if (!this.journalIndex.has(key)) {
      const index = { ops: new Map(), files: new Map() };
      this.refreshJournalIndex(ids, index);
      this.journalIndex.set(key, index);
    }
    return this.journalIndex.get(key);
  }

  readJournalMonth(ids, month) {
    return parseJournalLines(readText(this.file(ids, 'journal', `${month}.ndjson`)));
  }

  /**
   * Whether the journal ever recorded an op id. The program's applied_ops
   * decides whether a recent op was applied; this finds older ones.
   */
  async hasOp({ householdId, seriesId, opId }) {
    return this.journalMonthOf({ householdId, seriesId }, opId) !== null;
  }

  /** The revision of the newest journal entry, or null for an empty journal. */
  async lastJournalRevision(ids) {
    const [newest] = await this.readJournal({ ...ids, limit: 1 });
    return newest?.revision ?? null;
  }

  /** Newest first; optionally only entries that touch one meeting date. */
  async readJournal({ householdId, seriesId, date, limit = DEFAULT_JOURNAL_LIMIT }) {
    const ids = { householdId, seriesId };
    const months = listNames(this.file(ids, 'journal'))
      .filter((name) => JOURNAL_FILE.test(name))
      .map((name) => name.slice(0, 7))
      .sort()
      .reverse();
    const result = [];
    for (const month of months) {
      const entries = this.readJournalMonth(ids, month).reverse();
      for (const entry of entries) {
        if (date && !entryTouchesDate(entry, date)) {
          continue;
        }
        result.push(entry);
        if (result.length >= limit) {
          return result;
        }
      }
    }
    return result;
  }

  /** The journal entry of one op, read from the one month that holds it. */
  async readJournalEntry({ householdId, seriesId, opId }) {
    const ids = { householdId, seriesId };
    const month = this.journalMonthOf(ids, opId);
    if (!month) {
      return null;
    }
    const entries = this.readJournalMonth(ids, month);
    return entries.find((entry) => entry.op_id === opId) || null;
  }

  /* ---------- history ---------- */

  async readHistory(ids) {
    const raw = readText(this.file(ids, 'history.yml'));
    if (raw === null) {
      return { held: {}, aliases: {} };
    }
    const document = parseYaml(raw) || {};
    return { held: document.held || {}, aliases: document.aliases || {} };
  }

  async writeHistory({ householdId, seriesId, history }) {
    const ids = { householdId, seriesId };
    this.assertWritable(ids);
    const document = { held: history.held || {}, aliases: history.aliases || {} };
    saveYamlToPathAtomic(this.file(ids, 'history.yml'), document, { durable: true });
  }

  /* ---------- written lists ---------- */

  /**
   * The meeting on `date` (`sequence` 1+: a further meeting that day, a bonus);
   * a date (or series) that cannot name one is `invalid_id`.
   */
  occurrenceId(ids, date, sequence = 0) {
    try {
      return OccurrenceId.of(ids.seriesId, date, sequence);
    } catch {
      throw fail('invalid_id', 'Invalid meeting date');
    }
  }

  occurrenceFile(ids, date, sequence = 0) {
    return this.file(ids, 'plans', `${this.occurrenceId(ids, date, sequence).legacyPlanId()}${YAML_FILE}`);
  }

  /** The written list of the meeting on `date` (`sequence`: a further meeting that day), or null. */
  async readOccurrence({ householdId, seriesId, date, sequence = 0 }) {
    const ids = { householdId, seriesId };
    const raw = readText(this.occurrenceFile(ids, date, sequence));
    if (raw === null) {
      return null;
    }
    const document = parseYaml(raw);
    if (!validateWrittenPlan(document).valid || document.meeting_on !== date || document.plan_id !== this.occurrenceId(ids, date, sequence).legacyPlanId()) {
      throw fail('invalid_document', 'Invalid written list');
    }
    this.checkOwner(document, ids);
    return { document, digest: sha256(raw) };
  }

  /** A written list, saved under its plan id (a bonus's names its sequence: `occ-<date>-<n>`). */
  async writeOccurrence({ householdId, seriesId, plan }) {
    const ids = { householdId, seriesId };
    this.assertWritable(ids);
    const validation = validateWrittenPlan(plan);
    const occurrence = validation.valid ? OccurrenceId.tryParse(plan.plan_id, { seriesId }) : null;
    if (!validation.valid || !occurrence || occurrence.date !== plan.meeting_on || plan.plan_id !== occurrence.legacyPlanId()) {
      throw Object.assign(fail('invalid_document', 'Invalid written list'), { errors: validation.errors });
    }
    this.checkOwner(plan, ids);
    saveYamlToPathAtomic(this.occurrenceFile(ids, plan.meeting_on, occurrence.sequence), plan, { durable: true });
  }

  /**
   * Move a meeting's list out of `plans/` into `plans/<folder>/`: `_skipped`
   * for a skipped meeting, `_broken` for a file broken by hand, `_rescheduled`
   * for an open list whose meeting moved to another day.
   */
  async moveOccurrenceAside({ householdId, seriesId, date, folder: name = '_skipped' }) {
    const ids = { householdId, seriesId };
    this.assertWritable(ids);
    const source = this.occurrenceFile(ids, date);
    const folder = this.file(ids, 'plans', name);
    ensureDir(folder);
    renameFile(source, freeName(folder, path.basename(source)), { durable: true });
  }

  /**
   * Every written list of the series, oldest first: { date, document, digest }.
   * A file that cannot be read as a written list is { date, document: null, broken: true },
   * so one hand-broken file never stops the series. A further meeting's list
   * (`occ-<date>-<n>`, a bonus) is not listed: its readers here are keyed by date.
   */
  async listOccurrences(ids) {
    const dates = listNames(this.file(ids, 'plans'))
      .filter((name) => name.endsWith(YAML_FILE))
      .map((name) => name.slice(0, -YAML_FILE.length))
      .map((stem) => ({ stem, id: OccurrenceId.tryParse(stem, { seriesId: ids.seriesId }) }))
      .filter(({ stem, id }) => id && id.sequence === 0 && id.legacyPlanId() === stem)
      .map(({ id }) => id.date)
      .sort();
    const result = [];
    for (const date of dates) {
      try {
        const entry = await this.readOccurrence({ ...ids, date });
        result.push({ date, ...entry });
      } catch (error) {
        if (error.code !== 'invalid_document') {
          throw error;
        }
        result.push({ date, document: null, broken: true });
      }
    }
    return result;
  }

  /** Every plan file of the series, parsed but not validated, ordered by file name. */
  async listPlanFiles(ids) {
    const names = listNames(this.file(ids, 'plans'))
      .filter((name) => name.endsWith('.yml') && !name.startsWith('.'))
      .sort();
    const result = [];
    for (const name of names) {
      const planId = name.slice(0, -'.yml'.length);
      result.push({ planId, document: await this.readPlanFile({ ...ids, planId }) });
    }
    return result;
  }

  /** Any plan file by id, parsed but not validated (held history of either schema). */
  async readPlanFile({ householdId, seriesId, planId }) {
    const raw = readText(this.file({ householdId, seriesId }, 'plans', `${safe(planId)}.yml`));
    if (raw === null) {
      return null;
    }
    return parseYaml(raw);
  }

  /* ---------- moving a series onto a program: backup, install, restore ---------- */

  /** sha256 of every file of the series, by relative path; backups are left out. */
  async treeDigests(ids) {
    const root = this.seriesDir(ids);
    const { files } = walkTree(root, [BACKUPS]);
    return Object.fromEntries(files.map((file) => [file, bytesSha(readBinaryFromPath(path.join(root, file)))]));
  }

  backupDir(ids, name) {
    if (typeof name !== 'string' || !BACKUP_NAME.test(name)) {
      throw fail('backup_not_found', 'Unknown backup');
    }
    return this.file(ids, BACKUPS, name);
  }

  /**
   * Copy every file of the series, byte for byte, into `_backups/<name>/`
   * (`<name>.1`, `.2` … when taken; with `exclusive`, refused as
   * backup_exists instead), then write `receipt.yml` with a sha256
   * per file and the folders that existed. The receipt is written last: a
   * backup without one is incomplete.
   */
  async backupSeries(ids, { name, now, exclusive = false }) {
    this.assertWritable(ids);
    const root = this.seriesDir(ids);
    if (exclusive && dirExists(this.backupDir(ids, name))) {
      throw fail('backup_exists', `A backup named ${name} already exists; move it aside, then dry-run again`);
    }
    let chosen = name;
    for (let suffix = 1; dirExists(this.backupDir(ids, chosen)); suffix += 1) {
      chosen = `${name}.${suffix}`;
    }
    const target = this.backupDir(ids, chosen);
    const { files, directories } = walkTree(root, [BACKUPS]);
    const digests = {};
    for (const file of files) {
      const bytes = readBinaryFromPath(path.join(root, file));
      writeBinaryAtomic(path.join(target, file), bytes, { durable: true });
      digests[file] = bytesSha(bytes);
    }
    const receipt = {
      schema: 'agenda-program-backup/v1',
      household_id: ids.householdId,
      series_id: ids.seriesId,
      created_at: new Date(now).toISOString(),
      directories,
      files: digests,
    };
    saveYamlToPathAtomic(path.join(target, RECEIPT), receipt, { durable: true });
    return { name: chosen, receipt };
  }

  async readBackupReceipt(ids, name) {
    const raw = readText(path.join(this.backupDir(ids, name), RECEIPT));
    if (raw === null) {
      throw fail('backup_not_found', 'Backup not found');
    }
    const receipt = parseYaml(raw);
    if (receipt?.schema !== 'agenda-program-backup/v1' || !receipt.files) {
      throw fail('backup_not_found', 'Backup has no valid receipt');
    }
    return receipt;
  }

  /**
   * Put the series back exactly as the backup's receipt records it: every
   * file written back, every file and folder added since removed. Backups are
   * left alone. Refuses a backup whose copies no longer match their receipt.
   */
  async restoreBackup(ids, name) {
    this.assertWritable(ids);
    const receipt = await this.readBackupReceipt(ids, name);
    const source = this.backupDir(ids, name);
    const copies = {};
    for (const [file, digest] of Object.entries(receipt.files)) {
      const bytes = readBinaryFromPath(path.join(source, file));
      if (bytesSha(bytes) !== digest) {
        throw fail('backup_corrupt', `The backup copy of ${file} does not match its receipt`);
      }
      copies[file] = bytes;
    }
    const root = this.seriesDir(ids);
    const now = walkTree(root, [BACKUPS]);
    for (const file of now.files) {
      if (!Object.hasOwn(copies, file)) {
        deleteFileStrict(path.join(root, file), { durable: true });
      }
    }
    for (const [file, bytes] of Object.entries(copies)) {
      writeBinaryAtomic(path.join(root, file), bytes, { durable: true });
    }
    const kept = new Set(receipt.directories || []);
    for (const directory of [...now.directories].reverse()) {
      if (!kept.has(directory)) {
        deleteDir(path.join(root, directory));
      }
    }
    this.journalIndex.delete(this.laneKey(ids));
    return receipt;
  }

  /**
   * Install a series moved onto a program, in this order: program, history,
   * weekly plans retired (each already copied into `backup`, byte for byte),
   * and the v2 series document last, which is what makes the series a program
   * series. Callers hold the series lane.
   */
  async installProgramDocuments({ householdId, seriesId, series, program, history, retire = [], backup }) {
    const ids = { householdId, seriesId };
    this.assertWritable(ids);
    if (!validateSeriesV2(series).valid) {
      throw fail('invalid_document', 'Invalid series');
    }
    this.checkOwner(series, ids);
    await this.writeProgram({ ...ids, document: program });
    await this.writeHistory({ ...ids, history });
    for (const planId of retire) {
      const relative = `plans/${safe(planId)}.yml`;
      const original = this.file(ids, 'plans', `${planId}.yml`);
      const copy = path.join(this.backupDir(ids, backup), relative);
      if (bytesSha(readBinaryFromPath(original)) !== bytesSha(readBinaryFromPath(copy))) {
        throw fail('backup_corrupt', `The backup copy of ${relative} differs`);
      }
      deleteFileStrict(original, { durable: true });
    }
    saveYamlToPathAtomic(this.file(ids, 'series.yml'), series, { durable: true });
  }
}
