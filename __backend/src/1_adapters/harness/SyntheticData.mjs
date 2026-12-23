import { DatabaseSync } from 'node:sqlite';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import {
  dirExists, getStats, isFile, listYamlFiles, loadYaml, readTextFromPath, resolveRealPathStrict, writeFileAtomic,
} from '#system/utils/FileIO.mjs';

const MAX_TEXT = 1_000_000;
const MAX_ROWS = 200;

/** Reads and plants files in a synthetic data folder. Nothing outside the folder is reachable. */
export class SyntheticData {
  #root;

  constructor({ root }) { this.#root = resolveRealPathStrict(root); }

  #within(target) {
    const part = relative(this.#root, target);
    return part !== '' && !part.startsWith('..') && !isAbsolute(part);
  }

  // A link inside the folder must not lead out of it, so the nearest existing parent counts too.
  #resolve(path) {
    if (typeof path !== 'string' || !path || path.includes('\0')) return null;
    const file = resolve(this.#root, path);
    if (!this.#within(file)) return null;
    let existing = file;
    while (existing !== this.#root && !isFile(existing) && !dirExists(existing)) existing = dirname(existing);
    const real = resolveRealPathStrict(existing);
    return real === this.#root || this.#within(real) ? file : null;
  }

  file(path) {
    const file = this.#resolve(path);
    if (!file || !isFile(file) || getStats(file).size > MAX_TEXT) return null;
    return { path, text: readTextFromPath(file) };
  }

  database(path, table) {
    const file = this.#resolve(path);
    if (!file || !isFile(file)) return null;
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map(row => row.name);
      if (table === undefined) return { tables };
      if (!tables.includes(table)) return null;
      return { table, rows: db.prepare(`SELECT * FROM "${table.replaceAll('"', '""')}" LIMIT ${MAX_ROWS}`).all() };
    } finally { db.close(); }
  }

  plant(path, text) {
    const file = this.#resolve(path);
    if (!file || typeof text !== 'string' || text.length > MAX_TEXT) throw new Error('Invalid file');
    writeFileAtomic(file, text);
  }

  audit(runId) {
    const directory = resolve(this.#root, 'system/auth/audit');
    if (!dirExists(directory)) return [];
    return listYamlFiles(directory).map(name => loadYaml(resolve(directory, name)))
      .filter(row => row?.runId === runId).sort((a, b) => a.at - b.at);
  }
}
