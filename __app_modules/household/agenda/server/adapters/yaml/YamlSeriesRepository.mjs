/**
 * ISeriesRepository on one YAML file per series, `agendas/<series>.yml`,
 * beside the series' date-file folder `agendas/<series>/`.
 *
 * The aggregate version is stored in the file and checked on save: a save
 * whose expected version is not the stored one is refused (`stale_version`)
 * and nothing is written (C4). A first save expects version 0. Reads are
 * strict: a malformed file throws `invalid_document` naming the file and is
 * never read as missing, so a save over it fails too (Review Focus 5). A
 * missing file is `not_found`. Saves are atomic. A meeting-day change is a
 * change of the recurrence, so it is one write of this one file (F7/F8).
 * The version stays in the adapter's file; it is never a file revision.
 */
import path from 'node:path';
import yaml from 'js-yaml';
import { preserveAgendaFields } from './preserveAgendaFields.mjs';
import { dirExists, ensureDir, readDirectory, readTextFromPath, renameFile, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { Series } from '../../domain/entities/Series.mjs';
import { isSeriesId } from '../../domain/ids.mjs';

export const SERIES_SCHEMA = 'agenda-series/v3';
const OWNED_FIELDS = ['id', 'title', 'label', 'status', 'image', 'recurrence', 'sections', 'items',
  'standing', 'itemAliases', 'resumeAcrossOccurrences', 'displayStart', 'options'];
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

const fail = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });

function safe(value) {
  if (typeof value !== 'string' || !SAFE_ID.test(value) || value === '..') throw fail('invalid_id', 'Invalid path identity');
  return value;
}

function seriesId(value) {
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

export class YamlSeriesRepository {
  #tails = new Map();

  /** `agendasDir(householdId)`: the household's agendas directory, as composition resolved it. */
  constructor({ agendasDir, assertWritable = () => {} }) {
    if (typeof agendasDir !== 'function') throw new Error('agendasDir required');
    this.agendasDir = agendasDir;
    this.assertWritable = assertWritable;
  }

  location(householdId, id) {
    const name = `${seriesId(id)}.yml`;
    return { file: path.join(this.agendasDir(safe(householdId)), name), rel: name };
  }

  /** The stored series at its version, or null; throws `invalid_document` naming the file. */
  readStored(where, id) {
    return this.#readDocument(where, id)?.series ?? null;
  }

  #readDocument({ file, rel }, id) {
    const text = readText(file);
    if (text === null) return null;
    const invalid = (message, cause) => fail('invalid_document', message, { field: rel, path: rel, ...(cause ? { cause } : {}) });
    let document;
    try {
      document = yaml.load(text);
    } catch (error) {
      throw invalid('Malformed series file', error);
    }
    if (!document || typeof document !== 'object' || document.schema !== SERIES_SCHEMA) throw invalid('Not a series file');
    const { schema, version, ...plain } = document;
    if (!Number.isInteger(version) || version < 1) throw invalid('Invalid series version');
    if (plain.id !== id) throw invalid('Series file names another series');
    try {
      return { series: Series.fromPlain(plain, { version }), plain };
    } catch (error) {
      throw invalid(`Invalid series: ${error.message}`, error);
    }
  }

  /** The ids of the household's series files (`agendas/<series>.yml`), sorted; never the settings or the ledger. */
  async list({ householdId }) {
    const dir = this.agendasDir(safe(householdId));
    let entries;
    try {
      entries = readDirectory(dir, { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.yml'))
      .map((entry) => entry.name.slice(0, -'.yml'.length))
      .filter((id) => isSeriesId(id))
      .sort();
  }

  async exists({ householdId, seriesId: id }) {
    return readText(this.location(householdId, id).file) !== null;
  }

  async get({ householdId, seriesId: id }) {
    const where = this.location(householdId, id);
    const series = this.readStored(where, id);
    if (!series) throw fail('not_found', 'Series not found', { field: where.rel });
    return series;
  }

  async save({ householdId, series, expectedVersion }) {
    const where = this.location(householdId, series.id);
    return this.locked(where.file, async () => {
      const document = this.#readDocument(where, series.id);
      const stored = document?.series;
      const current = stored?.version ?? 0;
      if (current !== expectedVersion) {
        throw fail('stale_version', 'This series changed since it was read', { field: where.rel, expectedVersion, version: current });
      }
      this.assertWritable({ householdId, seriesId: series.id });
      const version = current + 1;
      const next = series.toPlain();
      const plain = stored ? preserveAgendaFields(document.plain, stored.toPlain(), next, OWNED_FIELDS, where.rel) : next;
      saveYamlToPathAtomic(where.file, { schema: SERIES_SCHEMA, version, ...plain }, { durable: true });
      return version;
    });
  }

  /**
   * Move a series out, recoverably: its file and its date folder go to
   * `agendas/_purged/<series>-<stamp>/`, after `check` accepts the series as
   * stored. A move, never a delete, under the same lock as a save. When the
   * moves happened but a directory fsync failed, the result says
   * `durable: false` rather than report a purge that took place as failed.
   */
  async purge({ householdId, seriesId: id, stamp, check }) {
    if (typeof stamp !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(stamp)) throw fail('invalid_id', 'Invalid purge stamp');
    const where = this.location(householdId, id);
    return this.locked(where.file, async () => {
      const stored = this.readStored(where, id);
      if (!stored) throw fail('not_found', 'Series not found', { field: where.rel });
      await check(stored);
      this.assertWritable({ householdId, seriesId: id });
      const agendas = path.dirname(where.file);
      const root = path.join(agendas, '_purged');
      ensureDir(root);
      let name = `${id}-${stamp}`;
      for (let suffix = 1; dirExists(path.join(root, name)); suffix += 1) name = `${id}-${stamp}.${suffix}`;
      const target = path.join(root, name);
      ensureDir(target);
      let durable = true;
      const move = (source, to) => {
        try {
          renameFile(source, to, { durable: true });
        } catch (error) {
          if (!dirExists(to) && readText(to) === null) throw error;
          durable = false;
        }
      };
      const folder = path.join(agendas, id);
      if (dirExists(folder)) move(folder, path.join(target, id));
      move(where.file, path.join(target, where.rel));
      return { seriesId: id, title: stored.title, purgedTo: `agendas/_purged/${name}`, durable };
    });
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
