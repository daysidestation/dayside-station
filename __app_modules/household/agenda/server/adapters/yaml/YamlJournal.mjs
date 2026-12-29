/**
 * IJournal on append-only NDJSON files, one per series and month (O9):
 *
 *   agendas/<series>/journal/<yyyy-mm>.ndjson
 *
 * One household per journal (the composition's). Each record is one line,
 * stamped with the instant it was appended (`at`), in the month of that
 * instant; the `failed` state and its `error` are kept as written. Reads
 * consult only the months that overlap the op-id retention window
 * (OP_ID_RETENTION_DAYS): an op older than that is unknown, and the files are
 * never rewritten or removed here.
 *
 * A crash mid-append leaves a last line with no newline. If it is a whole
 * record, only the newline was lost: reads return it and the next append ends
 * its line, so a record that was acted on is never removed. If it is a fragment,
 * reads skip it (it was never acknowledged) and the next append cuts it off.
 * Any other unreadable line fails the read loudly, naming the file.
 */
import path from 'node:path';
import { appendTextFile, readDirectory, readTextFromPath, truncateFile } from '#system/utils/FileIO.mjs';
import { isSeriesId, OccurrenceId } from '../../domain/ids.mjs';
import { OP_ID_RETENTION_DAYS } from '../../domain/agendaPolicy.mjs';

const MONTH_FILE = /^(\d{4})-(\d\d)\.ndjson$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

const fail = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });

function monthOf(instant) {
  return instant.toISOString().slice(0, 7);
}

function readText(file) {
  try {
    return readTextFromPath(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/** Every line starts with `{`, and no shorter piece of an object parses. */
function isWholeRecord(line) {
  try {
    const value = JSON.parse(line);
    return value !== null && typeof value === 'object';
  } catch {
    return false;
  }
}

export class YamlJournal {
  /** `agendasDir(householdId)`: the household's agendas directory, as composition resolved it. */
  constructor({ agendasDir, householdId, clock = () => new Date(), logger = console }) {
    if (typeof agendasDir !== 'function' || typeof householdId !== 'string' || !SAFE_ID.test(householdId)) {
      throw new Error('YamlJournal requires agendasDir and a household');
    }
    Object.assign(this, { agendasDir, householdId, clock, logger });
  }

  root() {
    return this.agendasDir(this.householdId);
  }

  /** The months whose files can hold a record inside the retention window, oldest first. */
  months() {
    const now = this.clock();
    const first = monthOf(new Date(now.getTime() - OP_ID_RETENTION_DAYS * DAY_MS));
    const last = monthOf(now);
    return (name) => name >= first && name <= last;
  }

  /** Every record in the window, in append order per file; files by series, then month. */
  readAll() {
    const inWindow = this.months();
    let seriesDirs;
    try {
      seriesDirs = readDirectory(this.root(), { withFileTypes: true }).filter((entry) => entry.isDirectory() && isSeriesId(entry.name)).map((entry) => entry.name).sort();
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    const records = [];
    for (const seriesId of seriesDirs) {
      const dir = path.join(this.root(), seriesId, 'journal');
      let names;
      try {
        names = readDirectory(dir).filter((name) => MONTH_FILE.test(name) && inWindow(name.slice(0, 7))).sort();
      } catch (error) {
        if (error.code === 'ENOENT') continue;
        throw error;
      }
      for (const name of names) records.push(...this.readFile(path.join(dir, name), `${seriesId}/journal/${name}`));
    }
    // Append order across files: by the instant each was appended (stable within a file).
    return records.map((record, order) => ({ record, order }))
      .sort((a, b) => (a.record.at ?? '').localeCompare(b.record.at ?? '') || a.order - b.order)
      .map(({ record }) => record);
  }

  readFile(file, rel) {
    const text = readText(file);
    if (!text) return [];
    const lines = text.split('\n');
    const torn = !text.endsWith('\n');
    const records = [];
    lines.forEach((line, index) => {
      if (!line.trim()) return;
      try {
        records.push(JSON.parse(line));
      } catch (error) {
        if (torn && index === lines.length - 1) {
          this.logger.warn?.('agenda.journal.torn_line_skipped', { file: rel });
          return;
        }
        throw fail('invalid_document', 'Unreadable journal line', { field: rel, path: rel, line: index + 1, cause: error });
      }
    });
    return records;
  }

  /**
   * The applied commands of one date (`<series>/<date>`, and a further meeting
   * that day, a bonus: `<series>/<date>-<n>`), newest first, for the planner's
   * "Changes this week": an op that was undone, and the undo itself, are left
   * out. A planner op the planner said was about that date (`said.date`) is
   * listed whole, its series commands included. Inside the op-id window only.
   */
  async dateChanges({ seriesId, date }) {
    const day = OccurrenceId.of(seriesId, date).toString();
    const onDay = (aggregate) => aggregate === day || (typeof aggregate === 'string' && aggregate.startsWith(`${day}-`) && /^[1-9]\d*$/.test(aggregate.slice(day.length + 1)));
    const ofDay = (aggregate, record) => onDay(aggregate) || record?.said?.date === date;
    const records = this.readAll().filter((record) => record.seriesId === seriesId);
    const undone = new Set(records.filter((record) => record.state === 'applied' && record.opId.endsWith(':undo')).map((record) => record.opId.slice(0, -':undo'.length)));
    const latest = new Map();
    for (const record of records) {
      if (!ofDay(record.aggregate, record) || record.opId.endsWith(':undo') || undone.has(record.opId)) continue;
      latest.set(`${record.opId}#${record.index}`, record);
    }
    return [...latest.values()].filter((record) => record.state === 'applied').reverse();
  }

  async find(opId) {
    return this.readAll().filter((record) => record.opId === opId);
  }

  async append(record) {
    if (record?.householdId !== this.householdId || !isSeriesId(record?.seriesId)) throw fail('invalid_id', 'A journal record names its household and series');
    const at = this.clock();
    const file = path.join(this.root(), record.seriesId, 'journal', `${monthOf(at)}.ndjson`);
    const existing = readText(file);
    if (existing && !existing.endsWith('\n')) {
      const kept = existing.slice(0, existing.lastIndexOf('\n') + 1);
      if (isWholeRecord(existing.slice(kept.length))) {
        appendTextFile(file, '\n', { durable: true });
        this.logger.warn?.('agenda.journal.line_completed', { seriesId: record.seriesId });
      } else {
        truncateFile(file, Buffer.byteLength(kept, 'utf8'));
        this.logger.warn?.('agenda.journal.torn_line_cut', { seriesId: record.seriesId, bytes: Buffer.byteLength(existing, 'utf8') - Buffer.byteLength(kept, 'utf8') });
      }
    }
    appendTextFile(file, `${JSON.stringify({ ...record, at: at.toISOString() })}\n`, { durable: true });
  }

  /** The latest record per command index of one op. */
  latest(records, opId) {
    const latest = new Map();
    for (const record of records) if (record.opId === opId) latest.set(record.index, record);
    return [...latest.values()].sort((a, b) => a.index - b.index);
  }

  async inverseOf(opId) {
    return this.latest(this.readAll(), opId).filter((record) => record.state === 'applied').reverse().map((record) => record.inverse);
  }

  async unfinished() {
    const records = this.readAll();
    const ids = [...new Set(records.map((record) => record.opId))];
    return ids.filter((opId) => {
      const latest = this.latest(records, opId);
      return latest.some((record) => record.state === 'pending') && !latest.some((record) => record.state === 'failed');
    });
  }
}
