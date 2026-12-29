/**
 * Append-only per-device day log: `<root>/<deviceId>/<YYYY-MM-DD>.yml`.
 *
 * WHY THIS EXISTS. Five hardware relays — omr, food scale, barcade, pressure
 * mat, automotive — each carried a private `appendRecord()` that was the same
 * twenty lines: mkdir, read the day file, parse a YAML list, push, dump it
 * back. Five copies of a read-modify-write, and five reasons for
 * `3_applications` to import `fs`, which Decision D5 bans outright ("Data
 * operations go through datastore ports").
 *
 * The relays keep what is genuinely theirs — which topic to listen on, what a
 * record looks like, how to dedupe — and hand the record here.
 *
 * BUCKETED BY LOCAL DAY, not UTC. The day comes from the record's own local
 * `ts` prefix so an evening-local reading does not spill into the next UTC
 * day's file; only if a record somehow lacks a parseable `ts` does it fall
 * back to today in the household's zone. That rule was already duplicated
 * across all five relays and is preserved exactly.
 */
import path from 'node:path';
import yaml from 'js-yaml';
import { getDateInTimezone } from '#domains/core/utils/time.mjs';
import { fileExistsAsync, keepUnreadableCopy, readTextFromPathAsync, writeFileAtomic } from '#system/utils/FileIO.mjs';

const DAY_PREFIX_RE = /^\d{4}-\d{2}-\d{2}/;
/** Device ids reach the filesystem, so keep them to a safe alphabet. */
const sanitize = (s) => String(s).replace(/[^a-zA-Z0-9_-]/g, '_');

export class YamlDayLogDatastore {
  #root; #timezone; #logger; #eventPrefix;

  /**
   * @param {object}  deps
   * @param {string}  deps.root        absolute history root, resolved by the composition root
   * @param {string}  deps.timezone    household zone, for the no-ts fallback only
   * @param {string} [deps.eventPrefix] log-event namespace, e.g. 'omr'
   * @param {object} [deps.logger]
   */
  constructor({ root, timezone, eventPrefix = 'day-log', logger = console } = {}) {
    if (!root) throw new Error('YamlDayLogDatastore requires root');
    this.#root = root;
    this.#timezone = timezone;
    this.#eventPrefix = eventPrefix;
    this.#logger = logger;
  }

  /** The local day a record belongs to. */
  #dayFor(record) {
    return (typeof record?.ts === 'string' && DAY_PREFIX_RE.test(record.ts))
      ? record.ts.slice(0, 10)
      : getDateInTimezone(new Date(), this.#timezone);
  }

  /** Absolute path of the file a record lands in — exposed for logging and tests. */
  fileFor(deviceId, record) {
    return path.join(this.#root, sanitize(deviceId), `${this.#dayFor(record)}.yml`);
  }

  /**
   * The day's rows. A missing file is the normal first-write case. A file that
   * cannot be opened throws. A file that is not a YAML list has its bytes kept
   * beside it before the day starts over, so neither the old rows nor the new
   * record is lost.
   */
  async #rowsForAppend(file) {
    let text;
    try {
      text = await readTextFromPathAsync(file);
    } catch (err) {
      if (err.code === 'ENOENT') return [];
      throw err;
    }
    let rows;
    let reason = 'not a list';
    try { rows = yaml.load(text); } catch (err) { reason = err.message; }
    if (Array.isArray(rows)) return rows;
    const kept = keepUnreadableCopy(file);
    this.#logger.warn?.(`${this.#eventPrefix}.persist.read_failed`, { file, kept, error: reason });
    return [];
  }

  /** Append one record to the day its own `ts` names. */
  async append(deviceId, record) {
    const file = this.fileFor(deviceId, record);
    const list = await this.#rowsForAppend(file);
    list.push(record);
    writeFileAtomic(file, yaml.dump(list, { indent: 2, lineWidth: -1, noRefs: true }));
    return file;
  }

  /**
   * Append keyed by an explicit epoch instead of the record's own `ts`.
   *
   * The automotive relay files a drive under the day it was actually driven,
   * which is not always the day the record was assembled, and it omits the
   * device id from the stored row because the directory already carries it.
   */
  async appendAt(deviceId, atEpoch, record, { omitKeys = [] } = {}) {
    const day = getDateInTimezone(new Date(atEpoch), this.#timezone);
    const file = path.join(this.#root, sanitize(deviceId), `${day}.yml`);
    const list = await this.#rowsForAppend(file);
    const row = { ...record };
    for (const k of omitKeys) delete row[k];
    list.push(row);
    writeFileAtomic(file, yaml.dump(list, { noRefs: true, lineWidth: -1 }));
    return file;
  }

  /** Does the device's log for that local day hold a row `matches` accepts? */
  async hasRowAt(deviceId, atEpoch, matches) {
    const day = getDateInTimezone(new Date(atEpoch), this.#timezone);
    const file = path.join(this.#root, sanitize(deviceId), `${day}.yml`);
    let text;
    try {
      text = await readTextFromPathAsync(file);
    } catch (err) {
      if (err.code === 'ENOENT') return false;
      throw err;
    }
    try {
      const rows = yaml.load(text);
      return Array.isArray(rows) && rows.some((row) => row && matches(row));
    } catch { return false; }
  }

  /**
   * Write one already-serialised document beneath a device, at a caller-chosen
   * relative path (`trips/2026-08/<id>.yml`). The caller owns the shape and the
   * dump; this owns only where it lands and that the directory exists.
   */
  async writeDocument(deviceId, relPath, contents) {
    const file = path.join(this.#root, sanitize(deviceId), relPath);
    writeFileAtomic(file, contents);
    return relPath;
  }

  /** True when a durable document already exists (used for retry-safe ACKs). */
  async documentExists(deviceId, relPath) {
    const file = path.join(this.#root, sanitize(deviceId), relPath);
    return fileExistsAsync(file);
  }
}

export default YamlDayLogDatastore;
