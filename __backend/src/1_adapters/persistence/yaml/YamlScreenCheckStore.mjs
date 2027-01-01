/**
 * What the checks after each deploy saw on a screen, and their pictures. Household data: the pictures show people.
 *
 * Path: hardware/screen-checks/DEVICE/, with `runs.yml` (newest first) and BUILD/PAGE.img. A build that is no longer in
 * `runs.yml` loses its pictures. Only the server writes here.
 */
import { join } from 'node:path';
import { deleteDir, ensureDir, fileExists, getLinkStatsIfPresent, listSubdirectories, loadYamlForUpdate, readBinary, saveYamlToPathAtomic, writeBinaryAtomic } from '#system/utils/FileIO.mjs';

const SAFE = /^[a-z0-9][a-z0-9_-]{0,99}$/i;
const validRuns = runs => Array.isArray(runs) && runs.every(row => typeof row?.build === 'string' && SAFE.test(row.build));

function index(folder) {
  const base = join(folder, 'runs');
  const files = [base + '.yml', base + '.yaml'].filter(path => getLinkStatsIfPresent(path));
  if (files.length > 1) throw new Error('Conflicting screen check indexes');
  const entry = loadYamlForUpdate(base, value => value?.schema === 1 && validRuns(value.runs));
  if (files.length && !entry.found) throw new Error('Unreadable screen check index');
  return entry;
}

export class YamlScreenCheckStore {
  #folder;

  /** @param {{ folder: string }} deps the household's `hardware/screen-checks` */
  constructor({ folder }) { this.#folder = folder; }

  #path(...parts) {
    if (!parts.every(part => SAFE.test(part))) throw new Error('Not a name of a screen check');
    return join(this.#folder, ...parts);
  }

  runs(deviceId) {
    const { found, value } = index(this.#path(deviceId));
    return found ? value.runs : [];
  }

  save(deviceId, runs) {
    const folder = this.#path(deviceId);
    if (!validRuns(runs)) throw new Error('Invalid screen check runs');
    // Validate the current index before replacing it or pruning any pictures.
    const { file, value } = index(folder);
    ensureDir(folder);
    saveYamlToPathAtomic(file ?? join(folder, 'runs.yml'), { ...value, schema: 1, runs });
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
