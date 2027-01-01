/**
 * What the checks after each deploy saw on a screen, and their pictures. Household data: the pictures show people.
 *
 * Path: hardware/screen-checks/DEVICE/, with `runs.yml` (newest first) and BUILD/PAGE.img. A build that is no longer in
 * `runs.yml` loses its pictures. Only the server writes here.
 */
import { join } from 'node:path';
import { deleteDir, ensureDir, fileExists, listSubdirectories, loadYamlForUpdate, readBinary, saveYamlToPathAtomic, writeBinaryAtomic } from '#system/utils/FileIO.mjs';

const SAFE = /^[a-z0-9][a-z0-9_-]{0,99}$/i;
const isRuns = document => document !== null && typeof document === 'object' && document.schema === 1 && Array.isArray(document.runs);

export class YamlScreenCheckStore {
  #folder;

  /** @param {{ folder: string }} deps the household's `hardware/screen-checks` */
  constructor({ folder }) { this.#folder = folder; }

  #path(...parts) {
    if (!parts.every(part => SAFE.test(part))) throw new Error('Not a name of a screen check');
    return join(this.#folder, ...parts);
  }

  runs(deviceId) {
    const { found, value } = loadYamlForUpdate(join(this.#path(deviceId), 'runs'), isRuns);
    return found ? value.runs : [];
  }

  save(deviceId, runs) {
    const folder = this.#path(deviceId);
    ensureDir(folder);
    saveYamlToPathAtomic(join(folder, 'runs.yml'), { schema: 1, runs });
    for (const build of listSubdirectories(folder)) if (SAFE.test(build) && !runs.some(run => run.build === build)) deleteDir(join(folder, build));
  }

  savePicture(deviceId, build, page, bytes) {
    const folder = this.#path(deviceId, build);
    ensureDir(folder);
    writeBinaryAtomic(join(folder, `${this.#name(page)}.img`), bytes);
  }

  picture(deviceId, build, page) {
    const file = join(this.#path(deviceId, build), `${this.#name(page)}.img`);
    return fileExists(file) ? readBinary(file) : null;
  }

  #name(page) { if (!SAFE.test(page)) throw new Error('Not a name of a page'); return page; }
}
