import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { getLinkStatsIfPresent, readBinaryFromPath, resolveRealPathStrict, writeBinaryAtomic, writeBinaryExclusive } from '#system/utils/FileIO.mjs';
import { acquireExclusiveFileLock } from '#system/utils/exclusiveFileLock.mjs';

const unavailable = () => Object.assign(new Error('Starter Library instance policy is unavailable'), { code: 'policy_unavailable' });
const contains = (parent, child) => {
  const path = relative(parent, child);
  return path === '' || (path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path));
};

function resolveThroughExistingParent(path) {
  try {
    return resolveRealPathStrict(path);
  } catch (error) {
    if (error.code !== 'ENOENT' || dirname(path) === path) throw error;
    return join(resolveThroughExistingParent(dirname(path)), relative(dirname(path), path));
  }
}

function directoryIdentity(path) {
  const stat = getLinkStatsIfPresent(path);
  // Other local users must not be able to replace policy and lock entries.
  if (!stat?.isDirectory() || (stat.mode & 0o022) || resolveRealPathStrict(path) !== path
    || (stat.uid !== 0 && stat.uid !== process.getuid?.())) throw unavailable();
  return stat.dev + ':' + stat.ino;
}

function regularEntry(path) {
  const entry = getLinkStatsIfPresent(path);
  if (entry && (!entry.isFile() || entry.nlink !== 1 || (entry.mode & 0o022)
    || (entry.uid !== 0 && entry.uid !== process.getuid?.()))) throw unavailable();
  return entry;
}

/** This directory is provisioned by the station administrator on a local durable volume. */
export class ReviewLedgerStore {
  #root;
  #rootIdentity;
  #ledgerPath;
  #lockPath;
  #markerPath;
  #cached;

  constructor({ root, householdRoot, mediaRoot }) {
    if (typeof root !== 'string' || !isAbsolute(root) || !householdRoot) throw unavailable();
    const path = resolve(root);
    for (const restoredRoot of [householdRoot, mediaRoot].filter(Boolean)) {
      const configured = resolve(restoredRoot);
      const real = resolveThroughExistingParent(configured);
      if ([configured, real].some(other => contains(path, other) || contains(other, path))) throw unavailable();
    }
    this.#rootIdentity = directoryIdentity(path);
    this.#root = path;
    this.#ledgerPath = join(path, 'starter-library-review.json');
    this.#lockPath = join(path, 'starter-library-review.lock');
    this.#markerPath = join(path, 'starter-library-review.initialized');
  }

  #checkRoot() {
    if (directoryIdentity(this.#root) !== this.#rootIdentity) throw unavailable();
  }

  #markInitialized() {
    if (regularEntry(this.#markerPath)) return;
    try {
      writeBinaryExclusive(this.#markerPath, Buffer.alloc(0), { durable: true, mode: 0o600 });
    } catch (error) {
      if (error.code !== 'EEXIST' || !regularEntry(this.#markerPath)) throw error;
    }
  }

  read() {
    this.#checkRoot();
    const initialized = regularEntry(this.#markerPath);
    const stat = regularEntry(this.#ledgerPath);
    if (!stat) {
      // Keep a running station closed if the policy file disappears.
      if (initialized || this.#cached) throw unavailable();
      return null;
    }
    // Establish the durable marker for earlier station ledgers as well.
    if (!initialized) this.#markInitialized();
    const key = [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':');
    if (this.#cached?.key === key) return this.#cached.state;
    const bytes = readBinaryFromPath(this.#ledgerPath);
    const state = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!state || typeof state !== 'object') throw unavailable();
    const after = regularEntry(this.#ledgerPath);
    // Another process can atomically replace the file during a read.
    if (after?.dev === stat.dev && after.ino === stat.ino) this.#cached = { key, state };
    return state;
  }

  async transact(operation) {
    let lock;
    for (let attempt = 0; !lock; attempt += 1) {
      this.#checkRoot();
      regularEntry(this.#lockPath);
      try {
        lock = await acquireExclusiveFileLock(this.#lockPath);
      } catch (error) {
        if (error.code !== 'FILE_LOCK_HELD') throw error;
        if (attempt === 100) throw Object.assign(error, { code: 'policy_busy' });
        await delay(20);
      }
    }
    let lost = false;
    lock.onLost(() => { lost = true; });
    const assertWriter = () => {
      this.#checkRoot();
      if (lost) throw unavailable();
    };
    try {
      return await operation(next => {
        assertWriter();
        regularEntry(this.#ledgerPath);
        writeBinaryAtomic(this.#ledgerPath, Buffer.from(JSON.stringify(next)), { durable: true, mode: 0o600 });
        this.#markInitialized();
        this.read();
      }, assertWriter);
    } finally {
      await lock.release();
    }
  }
}
