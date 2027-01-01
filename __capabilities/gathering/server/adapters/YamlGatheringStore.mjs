import path from 'node:path';
import { deleteFileStrict, loadYamlForUpdate, readDirectory, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { isGatheringRecord } from '../domain/Gathering.mjs';

const YAML = /\.ya?ml$/;
const ROWS = ['attendees', 'visits', 'activities'];

/** What a file holds beyond this version's fields stays, on the document and on each row that is still there. */
function keepFields(before, next) {
  if (!before) return next;
  const rows = Object.fromEntries(ROWS.map(name => [name,
    next[name].map(row => ({ ...before[name].find(({ id }) => id === row.id), ...row }))]));
  return { ...before, ...next, ...rows };
}

/**
 * One file for each open gathering. A file is read strictly before it is written or deleted: one that is damaged,
 * unreadable or a link is refused, and stays byte for byte.
 */
export class YamlGatheringStore {
  #directory;

  /** @param {{directory: () => string}} deps */
  constructor({ directory }) { this.#directory = directory; }

  /** Every saved gathering: `{ id, record }`, or `{ id, error }` for a file that is refused. */
  readAll() {
    let names;
    try { names = readDirectory(this.#directory()); } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    const ids = new Set(names.filter(name => YAML.test(name) && !name.startsWith('.')).map(name => name.replace(YAML, '')));
    return [...ids].map(id => {
      try { return { id, record: this.#read(id).value }; } catch (error) { return { id, error }; }
    });
  }

  save(record) {
    const { file, value } = this.#read(record.id);
    saveYamlToPathAtomic(file ?? path.join(this.#directory(), `${record.id}.yml`), keepFields(value, record), { preserveMode: true });
  }

  remove(id) {
    const { file } = this.#read(id);
    if (file) deleteFileStrict(file);
  }

  #read(id) {
    return loadYamlForUpdate(path.join(this.#directory(), id), value => isGatheringRecord(value) && value.id === id, { rejectLinks: true });
  }
}
