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
import { readTextFromPath, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { Series } from '../../domain/entities/Series.mjs';
import { isSeriesId } from '../../domain/ids.mjs';

export const SERIES_SCHEMA = 'agenda-series/v3';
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

  constructor({ pathForHousehold, assertWritable = () => {} }) {
    if (typeof pathForHousehold !== 'function') throw new Error('pathForHousehold required');
    this.pathForHousehold = pathForHousehold;
    this.assertWritable = assertWritable;
  }

  location(householdId, id) {
    const name = `${seriesId(id)}.yml`;
    return { file: path.join(this.pathForHousehold(safe(householdId)), 'agendas', name), rel: name };
  }

  /** The stored series at its version, or null; throws `invalid_document` naming the file. */
  readStored({ file, rel }, id) {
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
      return Series.fromPlain(plain, { version });
    } catch (error) {
      throw invalid(`Invalid series: ${error.message}`, error);
    }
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
      const stored = this.readStored(where, series.id);
      const current = stored?.version ?? 0;
      if (current !== expectedVersion) {
        throw fail('stale_version', 'This series changed since it was read', { field: where.rel, expectedVersion, version: current });
      }
      this.assertWritable({ householdId, seriesId: series.id });
      const version = current + 1;
      saveYamlToPathAtomic(where.file, { schema: SERIES_SCHEMA, version, ...series.toPlain() }, { durable: true });
      return version;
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
