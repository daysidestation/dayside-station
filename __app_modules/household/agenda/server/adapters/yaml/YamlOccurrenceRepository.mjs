/**
 * IOccurrenceRepository on YAML files: one file per occurrence,
 *
 *   agendas/<series>/YYYYMMDD.yml      the first meeting of a date
 *   agendas/<series>/YYYYMMDD-<n>.yml  a further meeting that day
 *
 * named by the occurrence's own date (a moved one keeps its file; S9). The
 * aggregate version is stored in the file and checked on save: a save whose
 * expected version is not the stored one is refused (`stale_version`) and
 * nothing is written (C4). Reads are strict: a malformed file throws
 * `invalid_document` naming the file and is never read as missing, so a save
 * over it fails too (Review Focus 5). A listing given an `invalid` array is
 * the one exception: it skips such a file and names it there, so one broken
 * date cannot stop the others closing. A missing file is `Occurrence.planned`
 * at version 0 (M4); an open occurrence still at its default is not written
 * (O12); a stored one saved back to its default is removed only when the
 * save asks (`removeDefault`; read as planned at version 0 again). Saves are atomic; held files are never removed.
 */
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import yaml from 'js-yaml';
import { preserveAgendaFields } from './preserveAgendaFields.mjs';
import { deleteFileStrict, readDirectory, readTextFromPath, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { Occurrence } from '../../domain/entities/Occurrence.mjs';
import { OccurrenceId, isSeriesId } from '../../domain/ids.mjs';

const SCHEMA = 'agenda-occurrence/v1';
const OWNED_FIELDS = ['id', 'origin', 'basis', 'status', 'movedTo', 'title', 'note', 'displayStart',
  'presence', 'itemChanges', 'oneOffItems', 'launchedAt', 'closed', 'held'];
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const DATE_FILE = /^(\d{4})(\d\d)(\d\d)(?:-([1-9]\d*))?\.yml$/;

const fail = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });

function safe(value) {
  if (typeof value !== 'string' || !SAFE_ID.test(value) || value === '..') throw fail('invalid_id', 'Invalid path identity');
  return value;
}

function series(value) {
  if (!isSeriesId(value)) throw fail('invalid_id', 'Invalid series id');
  return value;
}

function readText(file) {
  try {
    return readTextFromPath(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export class YamlOccurrenceRepository {
  #tails = new Map();

  /** `agendasDir(householdId)`: the household's agendas directory, as composition resolved it. */
  constructor({ agendasDir, assertWritable = () => {} }) {
    if (typeof agendasDir !== 'function') throw new Error('agendasDir required');
    this.agendasDir = agendasDir;
    this.assertWritable = assertWritable;
  }

  seriesDir(householdId, seriesId) {
    return path.join(this.agendasDir(safe(householdId)), series(seriesId));
  }

  location(householdId, occurrenceId) {
    const name = `${occurrenceId.fileStem()}.yml`;
    return { file: path.join(this.seriesDir(householdId, occurrenceId.seriesId), name), rel: `${occurrenceId.seriesId}/${name}` };
  }

  /** The stored occurrence and its version, or null; throws `invalid_document` naming the file. */
  readStored(where, occurrenceId) {
    return this.#readDocument(where, occurrenceId)?.occurrence ?? null;
  }

  #readDocument({ file, rel }, occurrenceId) {
    const text = readText(file);
    if (text === null) return null;
    const invalid = (message, cause) => fail('invalid_document', message, { field: rel, path: rel, ...(cause ? { cause } : {}) });
    let document;
    try {
      document = yaml.load(text);
    } catch (error) {
      throw invalid('Malformed occurrence file', error);
    }
    if (!document || typeof document !== 'object' || document.schema !== SCHEMA) throw invalid('Not an occurrence file');
    const { schema, version, ...plain } = document;
    if (!Number.isInteger(version) || version < 1) throw invalid('Invalid occurrence version');
    let occurrence;
    try {
      occurrence = Occurrence.fromPlain(plain, { version });
    } catch (error) {
      throw invalid(`Invalid occurrence: ${error.message}`, error);
    }
    if (!occurrence.id.equals(occurrenceId)) throw invalid('Occurrence file names another meeting');
    return { occurrence, plain };
  }

  async get({ householdId, occurrenceId }) {
    return this.readStored(this.location(householdId, occurrenceId), occurrenceId) ?? Occurrence.planned(occurrenceId);
  }

  async save({ householdId, occurrence, expectedVersion, removeDefault = false }) {
    const id = occurrence.id;
    const where = this.location(householdId, id);
    return this.locked(where.file, async () => {
      const document = this.#readDocument(where, id);
      const stored = document?.occurrence;
      const current = stored?.version ?? 0;
      if (current !== expectedVersion) {
        throw fail('stale_version', 'This meeting changed since it was read', { field: where.rel, expectedVersion, version: current });
      }
      if (!stored && occurrence.isDefault()) return current;
      this.assertWritable({ householdId, seriesId: id.seriesId });
      // With `removeDefault` (a carried meeting day and its undo, under `planner: series` only), a stored date put
      // back to its default is removed: nothing is left that the series would not make of it (O12). It reads as
      // planned at version 0 again. Extensions, including nested ones, keep the file alive.
      const next = occurrence.toPlain();
      const plain = stored ? preserveAgendaFields(document.plain, stored.toPlain(), next, OWNED_FIELDS, where.rel) : next;
      if (removeDefault && occurrence.isDefault() && isDeepStrictEqual(plain, next)) {
        deleteFileStrict(where.file, { durable: true });
        return 0;
      }
      const version = current + 1;
      saveYamlToPathAtomic(where.file, { schema: SCHEMA, version, ...plain }, { durable: true });
      return version;
    });
  }

  /** Every stored occurrence of a series, oldest date first. With `invalid`, an unreadable file is skipped and named there. */
  list(householdId, seriesId, invalid = null) {
    const dir = this.seriesDir(householdId, seriesId);
    let names;
    try {
      names = readDirectory(dir, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name);
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    const found = [];
    for (const name of names.sort()) {
      const match = DATE_FILE.exec(name);
      if (!match) continue;
      const fileDate = `${match[1]}-${match[2]}-${match[3]}`;
      let id = null;
      try { id = OccurrenceId.of(seriesId, fileDate, match[4] ? Number(match[4]) : 0); } catch { id = null; }
      if (!id) continue;
      try {
        found.push(this.readStored({ file: path.join(dir, name), rel: `${seriesId}/${name}` }, id));
      } catch (error) {
        if (!Array.isArray(invalid) || error.code !== 'invalid_document') throw error;
        invalid.push({ occurrenceId: id.toString(), code: error.code, field: error.field, message: error.message });
      }
    }
    return found;
  }

  async listOpen({ householdId, seriesId, invalid = null }) {
    return this.list(householdId, seriesId, invalid).filter((occurrence) => !occurrence.isClosed);
  }

  async listClosed({ householdId, seriesId, heldOn = {}, invalid = null }) {
    const { from = null, through = null } = heldOn ?? {};
    return this.list(householdId, seriesId, invalid)
      .filter((occurrence) => occurrence.isClosed)
      .filter(({ closed }) => (!from || closed.on.compare(from) >= 0) && (!through || closed.on.compare(through) <= 0));
  }

  async latestHeld({ householdId, seriesId, before = null }) {
    const held = this.list(householdId, seriesId)
      .filter((occurrence) => occurrence.status === 'held' && (!before || occurrence.effectiveDate.compare(before) < 0))
      .sort((a, b) => a.effectiveDate.compare(b.effectiveDate));
    return held.at(-1) ?? null;
  }

  /** One save at a time per file in this process, so the version check and the write are one step. */
  async locked(key, work) {
    const previous = this.#tails.get(key) ?? Promise.resolve();
    const result = previous.then(work, work);
    const tail = result.catch(() => {});
    this.#tails.set(key, tail);
    try {
      return await result;
    } finally {
      if (this.#tails.get(key) === tail) this.#tails.delete(key);
    }
  }
}
