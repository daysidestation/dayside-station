import path from 'node:path';
import {
  deleteFile, dirExists, ensureDir, fileExists, listDirs, listDirsMatching, listFiles,
  loadYaml, readBinary, removeEmptyDirectory, renameFile, saveYaml, yamlExists,
} from '#system/utils/FileIO.mjs';
import { legacySessionMediaPaths, sessionMediaPaths } from './sessionMediaPaths.mjs';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The shared media folders written before the household became part of the key:
 * {mediaRoot}/fitness/sessions/{date}/{id}/. A folder belongs to the one
 * household whose session records hold that ID. A folder claimed by several
 * households, or by none, belongs to nobody: it is reported and left alone.
 *
 * When one of several claimants deletes its session, the folder would look as
 * if it belonged to the other. The quarantine list remembers the dispute.
 */
export class LegacySessionMedia {
  #mediaRoot;
  #configService;
  #logger;

  constructor({ mediaRoot, configService, logger = null }) {
    this.#mediaRoot = mediaRoot;
    this.#configService = configService;
    this.#logger = logger;
  }

  /** Whether a shared folder exists for this session ID, whoever owns it. */
  exists(date, id) {
    return dirExists(legacySessionMediaPaths(this.#mediaRoot, date, id).mediaDir);
  }

  /** The shared folder's paths when `householdId` is its only owner, otherwise null. */
  ownedBy(date, id, householdId) {
    if (!this.exists(date, id)) return null;
    let claimants;
    try {
      claimants = this.#claimants(date, id, householdId);
    } catch (error) {
      this.#logger?.warn?.('fitness.session.media.legacy_owner_unknown', { sessionDate: date, sessionId: id, error: error.message });
      return null;
    }
    return claimants.length === 1 && claimants[0] === householdId
      ? legacySessionMediaPaths(this.#mediaRoot, date, id) : null;
  }

  /** Remember that several households claimed this folder, before one of them lets go of it. */
  quarantine(date, id, householdId) {
    const list = this.#quarantined();
    list[`${date}/${id}`] = { households: this.#claimants(date, id, householdId) };
    saveYaml(this.#quarantineFile, { version: 1, folders: list }, { durable: true });
    this.#logger?.warn?.('fitness.session.media.legacy_quarantined', { sessionDate: date, sessionId: id });
  }

  /**
   * Every shared folder, with the households that claim it.
   * @returns {{owned: Object[], shared: Object[], unclaimed: Object[]}} rows `{date, id, households, files}`
   */
  index() {
    const root = path.join(this.#mediaRoot, 'fitness', 'sessions');
    const result = { owned: [], shared: [], unclaimed: [] };
    for (const date of listDirsMatching(root, DATE).sort()) {
      for (const id of listDirs(path.join(root, date)).sort()) {
        const households = this.#claimants(date, id);
        const row = { date, id, households, files: filesUnder(path.join(root, date, id)).length };
        result[households.length === 1 ? 'owned' : households.length ? 'shared' : 'unclaimed'].push(row);
      }
    }
    return result;
  }

  /**
   * Move one unambiguously owned folder to its household's place. A file whose
   * name is taken there by different bytes stays where it is and is returned in
   * `kept`. Only the relocation command calls this.
   */
  relocate(date, id) {
    const [household, ...others] = this.#claimants(date, id);
    if (!household || others.length) return { moved: 0, kept: [], skipped: 'ambiguous' };
    const from = legacySessionMediaPaths(this.#mediaRoot, date, id).mediaDir;
    const to = sessionMediaPaths(this.#mediaRoot, household, date, id).mediaDir;
    const kept = [];
    let moved = 0;
    for (const relative of filesUnder(from)) {
      const source = path.join(from, relative);
      const target = path.join(to, relative);
      if (!fileExists(target)) {
        ensureDir(path.dirname(target));
        renameFile(source, target, { durable: true });
        moved += 1;
      } else if (readBinary(source)?.equals(readBinary(target))) {
        deleteFile(source);
        moved += 1;
      } else kept.push(relative);
    }
    removeEmptyTree(from);
    return { moved, kept, household };
  }

  get #quarantineFile() {
    return path.join(this.#mediaRoot, 'fitness', 'legacy-media-quarantine');
  }

  #quarantined() {
    return loadYaml(this.#quarantineFile)?.folders ?? {};
  }

  #claimants(date, id, asking = null) {
    const households = new Set(this.#configService.getAllHouseholdIds?.() ?? []);
    if (asking) households.add(asking);
    const claimants = new Set([...households].filter((hid) => yamlExists(
      path.join(this.#configService.getHouseholdPath('fitness/log', hid), date, id))));
    for (const hid of this.#quarantined()[`${date}/${id}`]?.households ?? []) claimants.add(hid);
    return [...claimants].sort();
  }
}

function filesUnder(dir, prefix = '') {
  return [
    ...listFiles(dir, { excludeHidden: false }).map((name) => path.join(prefix, name)),
    ...listDirs(dir).flatMap((name) => filesUnder(path.join(dir, name), path.join(prefix, name))),
  ];
}

function removeEmptyTree(dir) {
  for (const name of listDirs(dir)) removeEmptyTree(path.join(dir, name));
  removeEmptyDirectory(dir);
}
