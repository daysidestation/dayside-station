import path from 'path';
import { ensureDir, listSubdirectories, listYamlFiles, loadYamlSafe, saveYaml } from '#system/utils/FileIO.mjs';
import { createRecentFiles } from '#system/utils/recentFiles.mjs';
import { createParsedRunLoader } from './parsedRunFiles.mjs';

// Reflex Ball runs: fitness/log/reflex-ball/<date>/<runId>.yml in the
// household folder, one file per run (the Skyline games' layout), plus
// index.yml beside the date folders: each player's top runs, so the board
// never reads every run. Parsed runs are kept per file signature.

export class YamlReflexBallRunDatastore {
  #load = createParsedRunLoader();
  #recent;

  constructor({ configService, now } = {}) {
    if (!configService) throw new Error('YamlReflexBallRunDatastore requires configService');
    this.configService = configService;
    this.#recent = createRecentFiles({ now });
  }
  _base(householdId) { return this.configService.getHouseholdPath('fitness/log/reflex-ball', householdId); }
  _date(record) { return String(record?.run?.started_at || '').slice(0, 10); }
  _file(record, householdId) { return path.join(this._base(householdId), this._date(record), record.run.id); }
  async create(record, householdId) {
    const file = this._file(record, householdId);
    ensureDir(path.dirname(file));
    saveYaml(file, record);
    return `${file}.yml`;
  }
  /** Rewrite a stored run (an admin's verification). */
  async update(record, householdId) {
    const file = this._file(record, householdId);
    saveYaml(file, record);
    this.#load.forget(file);
    return `${file}.yml`;
  }
  /** The players' best index, or null when there is none yet. */
  async readIndex(householdId) {
    return loadYamlSafe(path.join(this._base(householdId), 'index')) || null;
  }
  async writeIndex(index, householdId) {
    ensureDir(this._base(householdId));
    saveYaml(path.join(this._base(householdId), 'index'), index);
  }
  async findById(runId, householdId) {
    for (const date of this._dates(householdId)) {
      const found = this.#load(path.join(this._base(householdId), date, runId));
      if (found) return found;
    }
    return null;
  }
  async findByDate(date, householdId) {
    return this.#files(date, householdId).map((f) => f.record).filter(Boolean);
  }
  /**
   * The day's runs, and from the same listing `unread`: the ids of its run
   * files that are not readable YAML, or that this process saw there before
   * and are gone; `unreadable`: those of them that would not open; `fresh`:
   * whether it only started to read this day in the last hour. Throws when the
   * day's folder cannot be listed.
   */
  async readDate(date, householdId) {
    const unreadable = [];
    const files = this.#files(date, householdId, (id) => { unreadable.push(id); return null; });
    const { gone, fresh } = this.#recent.gone(this._base(householdId), { from: date, to: date }, files.map(({ id }) => ({ name: `${date}/${id}`, days: [date] })));
    return {
      runs: files.map((f) => f.record).filter(Boolean),
      unread: [...files.filter((f) => !f.record).map((f) => f.id), ...gone.map((name) => path.basename(name))],
      unreadable,
      fresh,
    };
  }
  async findAll(householdId) {
    return (await Promise.all(this._dates(householdId).map((date) => this.findByDate(date, householdId)))).flat();
  }
  /** `onError(id)` stands in for a run that will not open; without it the read fails. */
  #files(date, householdId, onError = null) {
    const dir = path.join(this._base(householdId), date);
    const read = (id) => {
      try { return this.#load(path.join(dir, id)); } catch (err) {
        if (!onError) throw err;
        return onError(id);
      }
    };
    return listYamlFiles(dir).map((id) => ({ id, record: read(id) }));
  }
  _dates(householdId) {
    // Throws when the folder is there but cannot be listed; a missing one is no runs.
    return listSubdirectories(this._base(householdId)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  }
}
