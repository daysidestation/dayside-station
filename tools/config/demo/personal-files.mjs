/** File helpers shared by the personal and reading apps' demo writers. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import moment from 'moment-timezone';
import { DataService } from '../../../__backend/src/1_adapters/persistence/files/DataService.mjs';

/** Every generated row carries this in its id or `seed` field, so a rerun replaces only its own rows. */
export const PREFIX = 'dayside-demo-seed__';
export const SEED_MARK = 'dayside-demo';
export const noLogger = { debug() {}, info() {}, warn() {}, error() {}, child() { return this; } };

export function openData(dataDir, head) {
  return new DataService({
    configService: {
      getDataDir: () => dataDir,
      getHeadOfHousehold: () => head,
      getHouseholdPath: (relative) => path.join(dataDir, 'household', relative || ''),
    },
  });
}

export const hexId = (text) => createHash('md5').update(PREFIX + text).digest('hex');
/** The instant of a local time such as '07:20' or '6:00 PM'. */
export function isoAt(date, time, timeZone) {
  const instant = moment.tz(`${date} ${time}`, ['YYYY-MM-DD HH:mm', 'YYYY-MM-DD h:mm A'], true, timeZone);
  if (!instant.isValid()) throw new Error(`Not a local time: ${date} ${time}`);
  return instant.toISOString();
}
export const dayNumber = (date) => Math.round(Date.parse(`${date}T00:00:00Z`) / 86400000);
export const weekdayOf = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();

const isOurs = (row) => row?.seed === SEED_MARK || String(row?.id ?? row?.order_id ?? '').startsWith(PREFIX);

/** JSON with sorted keys, so two copies of a row compare equal whatever order they were saved in. */
function stable(value) {
  if (Array.isArray(value)) return `[${value.map((item) => stable(item ?? null)).join(',')}]`;
  if (!value || typeof value !== 'object') return JSON.stringify(value);
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
}
const plain = (value) => (value == null ? null : JSON.parse(JSON.stringify(value)));
export const sameContent = (a, b) => stable(plain(a)) === stable(plain(b));
const digest = (row) => createHash('md5').update(stable(plain(row))).digest('hex').slice(0, 12);
const idOfRow = (row) => row?.id ?? row?.order_id;

/**
 * What the seeder wrote last time, kept beside the data. It tells a visitor's change
 * from our own older copy: a row that differs was edited, a row that is gone was deleted.
 * Both are left alone. Rows we wrote that are no longer generated roll off.
 */
export function openLedger(dataDir, area) {
  const file = path.join(dataDir, 'system', 'demo-seed', `${area}.json`);
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  const book = before ? JSON.parse(before) : { facts: {}, rows: {} };

  function merge(key, existing, generated, idOf = idOfRow) {
    const rows = Array.isArray(existing) ? existing : [];
    const known = existing == null ? null : book.rows[key];
    // A row just like the one coming now is ours too: a stopped run wrote it without noting it here.
    const coming = new Map(generated.map((row) => [idOf(row), digest(row)]));
    const ours = (row) => (known ? [known[idOf(row)], coming.get(idOf(row))].includes(digest(row)) : isOurs(row));
    const kept = rows.filter((row) => !ours(row));
    const taken = new Set(kept.map(idOf).filter(Boolean));
    const present = new Set(rows.map(idOf));
    const next = {};
    const added = generated.filter((row) => {
      const id = idOf(row);
      const deleted = known?.[id] !== undefined && !present.has(id);
      next[id] = (deleted || taken.has(id)) && known?.[id] ? known[id] : digest(row);
      return !deleted && !taken.has(id);
    });
    book.rows[key] = next;
    return [...kept, ...added];
  }

  return {
    facts: book.facts,
    merge,
    /** The same for a file keyed by date. */
    mergeDays(key, existing, generated) {
      const flat = (days) => days && Object.entries(days).flatMap(([date, rows]) => (rows ?? []).map((row) => ({ date, row, ...(isOurs(row) ? { seed: SEED_MARK } : {}) })));
      const days = {};
      for (const { date, row } of merge(key, flat(existing), flat(generated), (entry) => idOfRow(entry.row))) (days[date] ??= []).push(row);
      return Object.fromEntries(Object.entries(days).sort(([a], [b]) => a.localeCompare(b)));
    },
    save() {
      const after = `${JSON.stringify(book)}\n`;
      if (after === before) return;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(`${file}.tmp`, after);
      fs.renameSync(`${file}.tmp`, file);
    },
  };
}

/** Write only when the content is new. */
export function writeChanged(before, after, write) {
  if (before == null || !sameContent(before, after)) write(after);
}
