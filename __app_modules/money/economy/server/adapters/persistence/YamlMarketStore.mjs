/**
 * YAML persistence for the household market (spec §3.5). Dumb storage, no
 * policy. Layout under <baseDir> (data/household/apps/economy/market/):
 *
 *   journal/{YYYY-MM-DD}.yml  append-only transactions, sharded by txn date
 *   state/{collection}.yml    mutable projections: entitlements, grants,
 *                             intents, instruments, accounts, approvals, quotes
 *   balances.yml              rebuildable cache of the folded journal
 *   snapshots/{name}/         a copy of journal/ and chosen state files from
 *                             one moment, with snapshot.yml saying when
 *
 * One household lock serializes every read-check-write. It is reentrant
 * inside its running body (AsyncLocalStorage), like the per-user ledger lock.
 * Every write is staged then renamed. A journal shard that does not parse is
 * never appended to and a strict read throws CORRUPT_JOURNAL.
 */
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  loadYaml, loadYamlForUpdate, saveYamlToPathAtomic, fileSignature, dirExists, listEntries, getLinkStatsIfPresent,
  readYamlFromPath, readDirectory, copyDirectoryOnce, copyFileOnce, renameFile,
} from '#system/utils/FileIO.mjs';

const SHARD = /^\d{4}-\d{2}-\d{2}\.yml$/;
// YAML timestamps and binary scalars are objects too, but cannot hold a collection.
const stateMap = value => Object.prototype.toString.call(value) === '[object Object]';

const queues = new Map();
const held = new AsyncLocalStorage();

function holds(key) {
  for (let t = held.getStore(); t; t = t.parent) if (t.live && t.key === key) return true;
  return false;
}
function enqueue(key, fn) {
  const run = (queues.get(key) ?? Promise.resolve()).then(() => {
    const token = { key, live: true, parent: held.getStore() };
    return held.run(token, async () => { try { return await fn(); } finally { token.live = false; } });
  });
  const tail = run.catch(() => {});
  queues.set(key, tail);
  tail.then(() => { if (queues.get(key) === tail) queues.delete(key); });
  return run;
}

export class MarketStoreError extends Error {
  constructor(code, message, details = {}) { super(message); this.name = 'MarketStoreError'; this.code = code; this.details = details; }
}

function writeAtomic(file, value) {
  saveYamlToPathAtomic(file, value, { noRefs: true, lineWidth: 160, preserveMode: true });
}

function readYaml(file, { strict = false, forAppend = false } = {}) {
  try {
    if (!strict) return loadYaml(file);
    if (!getLinkStatsIfPresent(file)) return null;
    const rows = readYamlFromPath(file);
    // Legacy blank days contributed no transactions. Never use that fallback
    // to authorize replacing a shard in an append.
    if (rows == null && !forAppend) return [];
    if (!Array.isArray(rows)) throw new Error('Expected a journal list');
    return rows;
  } catch {
    if (strict) throw new MarketStoreError('CORRUPT_JOURNAL', `cannot parse or read ${path.basename(file)}`, { file });
    return null;
  }
}

export class YamlMarketStore {
  #base;
  #key;

  /** @param {{ baseDir: string }} opts */
  constructor({ baseDir }) {
    if (!baseDir) throw new MarketStoreError('MISSING_DEPENDENCY', 'YamlMarketStore requires baseDir');
    this.#base = baseDir;
    this.#key = `market:${path.resolve(baseDir)}`;
  }

  get baseDir() { return this.#base; }

  /** Run fn under the household market lock (reentrant). */
  withLock(fn) {
    return holds(this.#key) ? Promise.resolve().then(fn) : enqueue(this.#key, fn);
  }

  #shard(day) { return path.join(this.#base, 'journal', `${day}.yml`); }
  #state(name) { return path.join(this.#base, 'state', `${name}.yml`); }

  /**
   * Append transactions (all to their date shards) atomically per shard.
   * Returns the journal's version just before and just after: nothing else in
   * this process runs in between.
   */
  async appendTransactions(txns) {
    return this.withLock(() => {
      const before = this.journalVersion();
      const byDay = new Map();
      for (const t of txns) {
        const day = String(t.at).slice(0, 10);
        if (!byDay.has(day)) byDay.set(day, []);
        byDay.get(day).push(t);
      }
      // Validate every affected day first. A bad later shard must not leave
      // a partially appended batch that duplicates transactions on retry.
      const changes = [...byDay].map(([day, list]) => {
        const file = this.#shard(day);
        const existing = readYaml(file, { strict: true, forAppend: true });
        return [file, [...(existing ?? []), ...list]];
      });
      for (const [file, rows] of changes) writeAtomic(file, rows);
      return { before, after: this.journalVersion() };
    });
  }

  /**
   * Changes whenever any shard does, whoever wrote it: this process, a command
   * line tool, a file sync or a hand edit, renamed into place or rewritten.
   */
  journalVersion() {
    const dir = path.join(this.#base, 'journal');
    if (!dirExists(dir)) return '';
    return listEntries(dir).filter((f) => SHARD.test(f)).sort().map((f) => `${f}:${fileSignature(path.join(dir, f))}`).join('|');
  }

  /** Every transaction, oldest first. strict throws on a bad shard. */
  readJournal({ strict = false, fromDay = null } = {}) {
    const dir = path.join(this.#base, 'journal');
    let days;
    try {
      if (!getLinkStatsIfPresent(dir)) return [];
      days = readDirectory(dir).filter((f) => SHARD.test(f)).sort();
    } catch {
      if (strict) throw new MarketStoreError('CORRUPT_JOURNAL', 'cannot list journal', { file: dir });
      return [];
    }
    const out = [];
    for (const f of days) {
      if (fromDay && f.slice(0, 10) < fromDay) continue;
      const v = readYaml(path.join(dir, f), { strict });
      if (Array.isArray(v)) out.push(...v);
    }
    return out;
  }

  /** A state collection: a map keyed by id. */
  readState(name) { const v = readYaml(this.#state(name)); return stateMap(v) ? v : {}; }
  async writeState(name, value) {
    if (!stateMap(value)) throw new MarketStoreError('INVALID_STATE', 'Expected a state mapping');
    await this.updateState(name, () => value);
  }
  /** Read-modify-write one collection under the lock. */
  updateState(name, fn) {
    return this.withLock(async () => {
      const file = this.#state(name);
      // The display fallback in readState cannot authorize a replacement.
      const { value: cur = {} } = loadYamlForUpdate(file, stateMap);
      const next = (await fn(cur)) ?? cur;
      if (!stateMap(next)) throw new MarketStoreError('INVALID_STATE', 'Expected a state mapping');
      writeAtomic(file, next);
      return next;
    });
  }

  /**
   * Keep a copy of the journal and the named state collections as they are
   * now, taken together under the lock, in snapshots/<name>/ (the same layout,
   * so a store opened on that folder reads it). Taken once: a snapshot that
   * exists is returned as it is. A journal that does not parse is not copied.
   * @returns {{ name, takenAt, transactions, states: Record<string, number> }}
   */
  snapshot(name, { states = [], takenAt = new Date().toISOString() } = {}) {
    return this.withLock(() => {
      const dir = path.join(this.#base, 'snapshots', name);
      const kept = readYaml(path.join(dir, 'snapshot.yml'));
      if (kept) return kept;
      const transactions = this.readJournal({ strict: true }).length;
      const staging = `${dir}.staging-${process.pid}-${Date.now()}`;
      copyDirectoryOnce(path.join(this.#base, 'journal'), path.join(staging, 'journal'));
      const counts = {};
      for (const s of states) {
        copyFileOnce(this.#state(s), path.join(staging, 'state', `${s}.yml`));
        counts[s] = Object.keys(this.readState(s)).length;
      }
      const manifest = { name, takenAt, transactions, states: counts };
      writeAtomic(path.join(staging, 'snapshot.yml'), manifest);
      renameFile(staging, dir);
      return manifest;
    });
  }

  /** A snapshot's journal and state collections, or null when there is none. */
  readSnapshot(name, { states = [] } = {}) {
    const dir = path.join(this.#base, 'snapshots', name);
    const manifest = readYaml(path.join(dir, 'snapshot.yml'));
    if (!manifest) return null;
    const copy = new YamlMarketStore({ baseDir: dir });
    return { manifest, journal: copy.readJournal({ strict: true }), states: Object.fromEntries(states.map((s) => [s, copy.readState(s)])) };
  }

  readBalances() { return readYaml(path.join(this.#base, 'balances.yml')) || null; }
  writeBalances(value) { writeAtomic(path.join(this.#base, 'balances.yml'), value); }
}
