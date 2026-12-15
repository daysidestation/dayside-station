/**
 * ILaunchRepository in the container temp dir (owner decision 9): one JSON record per launch,
 * `<root>/<launchId>.json`. The root is given by composition, from config through the path
 * resolver; this adapter names no directory of its own.
 *
 * A missing root or record means no launch. Records are machine-local and lost on redeploy, so
 * nothing durable may depend on them (the agenda records `launchedAt` on its own occurrence).
 * A record that cannot be read is logged and skipped, never taken for a launch.
 */
import path from 'node:path';
import { deleteFile, ensureDir, readDirectory, readTextFromPath, writeFileAtomic } from '#system/utils/FileIO.mjs';
import { Launch } from '../../domain/launch/Launch.mjs';

const LAUNCH_FILE = /^[A-Za-z0-9_-]{1,128}\.json$/;
const LAUNCH_ID = /^[A-Za-z0-9_-]{1,128}$/;

export class RuntimeLaunchRepository {
  #tails = new Map();

  constructor({ root, logger = console }) {
    if (typeof root !== 'string' || !path.isAbsolute(root)) throw new Error('RuntimeLaunchRepository requires an absolute root');
    this.root = root;
    this.logger = logger;
  }

  /** Work on one launch scope runs one at a time, in arrival order (one promise chain per scope key). */
  withScope(scopeKey, fn) {
    const result = (this.#tails.get(scopeKey) ?? Promise.resolve()).then(() => fn());
    const tail = result.then(() => {}, () => {});
    this.#tails.set(scopeKey, tail);
    tail.then(() => { if (this.#tails.get(scopeKey) === tail) this.#tails.delete(scopeKey); });
    return result;
  }

  #file(launchId) {
    if (!LAUNCH_ID.test(launchId ?? '')) return null;
    return path.join(this.root, `${launchId}.json`);
  }

  #read(file) {
    let text;
    try {
      text = readTextFromPath(file);
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    try {
      return Launch.fromRecord(JSON.parse(text));
    } catch (error) {
      this.logger.warn?.('participant.launch.record_unreadable', { file: path.basename(file), code: error.code ?? null });
      return null;
    }
  }

  async all() {
    let names;
    try {
      names = readDirectory(this.root);
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    return names.filter((name) => LAUNCH_FILE.test(name)).map((name) => this.#read(path.join(this.root, name))).filter(Boolean);
  }

  async inScope(scopeKey) { return (await this.all()).filter((l) => l.scopeKey === scopeKey).sort((a, b) => a.attempt - b.attempt); }
  async withResumeKey(resumeKey) { return (await this.all()).filter((l) => l.resumeKey === resumeKey); }
  async withOccurrence(occurrenceKey) { return (await this.all()).filter((l) => l.occurrenceKey === occurrenceKey); }

  async get(launchId) {
    const file = this.#file(launchId);
    return file ? this.#read(file) : null;
  }

  async save(launch) {
    const file = this.#file(launch.id);
    if (!file) throw Object.assign(new Error('Invalid launch id'), { code: 'invalid_launch' });
    ensureDir(this.root);
    writeFileAtomic(file, JSON.stringify(launch.toRecord()));
  }

  async remove(launchId) {
    const file = this.#file(launchId);
    return file ? deleteFile(file) : false;
  }
}
