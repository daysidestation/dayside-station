import path from 'node:path';
import { ISessionTrashStore } from "../application/ports/ISessionTrashStore.mjs";
import {
  buildContainedPath,
  deleteDirAsync,
  fileExistsAsync,
  getFileStatsAsync,
  readDirectoryAsync,
} from '#system/utils/FileIO.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';

/**
 * Filesystem persistence for the trash trees of fitness sessions: one per
 * household, and the shared one that older versions filled.
 */
export class FilesystemSessionTrashStore extends ISessionTrashStore {
  #fitnessDir;

  constructor({ mediaDir } = {}) {
    super();
    if (!mediaDir) {
      throw new InfrastructureError('FilesystemSessionTrashStore requires mediaDir', { code: 'MISSING_DEPENDENCY' });
    }
    this.#fitnessDir = path.resolve(mediaDir, 'fitness');
  }

  async listRetentionBatches() {
    const households = await subdirectories(path.join(this.#fitnessDir, 'households'));
    const batches = [];
    let found = false;
    for (const household of [null, ...households]) {
      const root = this.#root(household);
      if (!(await fileExistsAsync(root))) continue;
      found = true;
      for (const date of await subdirectories(root)) batches.push(await this.#batch(household, date));
    }
    return found ? batches : null;
  }

  async #batch(household, date) {
    const ids = await subdirectories(this.#contained(household, date));
    const entries = await Promise.all(ids.map(async (id) => {
      try {
        return { id, trashedAt: (await getFileStatsAsync(this.#contained(household, date, id))).mtimeMs || 0 };
      } catch (error) {
        return { id, error };
      }
    }));
    return { household, date, entries };
  }

  async permanentlyDelete({ household = null, date, id }) {
    await deleteDirAsync(this.#contained(household, date, id), { force: true });
  }

  async pruneBatchIfEmpty({ household = null, date }) {
    const dateDir = this.#contained(household, date);
    if ((await subdirectories(dateDir)).length > 0) return false;
    await deleteDirAsync(dateDir, { force: true });
    return true;
  }

  #root(household) {
    return household === null ? path.join(this.#fitnessDir, '_trash')
      : path.join(this.#fitnessDir, 'households', segment(household), '_trash');
  }

  #contained(household, ...segments) {
    const candidate = buildContainedPath(this.#root(household), segments.map(segment).join('/'));
    if (!candidate) throw new InfrastructureError('trash entry escaped root', { code: 'INVALID_TRASH_KEY' });
    return candidate;
  }
}

function segment(value) {
  if (!/^[A-Za-z0-9._-]+$/.test(String(value)) || /^\.+$/.test(String(value))) {
    throw new InfrastructureError('invalid trash entry key', { code: 'INVALID_TRASH_KEY' });
  }
  return String(value);
}

async function subdirectories(directory) {
  try {
    return (await readDirectoryAsync(directory, { withFileTypes: true }))
      .filter(entry => entry.isDirectory())
      .map(entry => entry.name);
  } catch {
    return [];
  }
}
