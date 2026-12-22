import path from 'path';
import { ensureDir, listSubdirectories, listYamlFiles, loadYamlSafe, saveYaml } from '#system/utils/FileIO.mjs';
import { createParsedRunLoader, createRunLogReader } from './parsedRunFiles.mjs';

export class YamlSkylineGliderRunDatastore {
  #load = createParsedRunLoader();
  #readLog;

  constructor({ configService, now } = {}) {
    if (!configService) throw new Error('YamlSkylineGliderRunDatastore requires configService');
    this.configService = configService;
    this.#readLog = createRunLogReader({ load: this.#load, scoreOf: (record) => record.result?.outcome?.score, now });
  }
  _base(householdId) { return this.configService.getHouseholdPath('fitness/log/skyline-glider', householdId); }
  _date(record) { return String(record?.run?.started_at || '').slice(0, 10); }
  async create(record, householdId) {
    const dir = path.join(this._base(householdId), this._date(record));
    ensureDir(dir);
    const file = path.join(dir, record.run.id);
    saveYaml(file, record);
    return `${file}.yml`;
  }
  async findById(runId, householdId) {
    for (const date of this._dates(householdId)) {
      const found = loadYamlSafe(path.join(this._base(householdId), date, runId));
      if (found) return found;
    }
    return null;
  }
  async findByDate(date, householdId) {
    const dir = path.join(this._base(householdId), date);
    return listYamlFiles(dir).map((id) => this.#load(path.join(dir, id))).filter(Boolean);
  }
  /**
   * Every run, and in the same pass what it could not see: `unread`, the run
   * files of the days `from` to `to` that are not whole or have gone,
   * `unreadable`, those of any date that failed to open, and `fresh`, whether
   * it only started to read those days in the last hour. A run missing here
   * does not make the read fail, as it does in `findAll`.
   * @returns {Promise<{runs: object[], unread: string[], unreadable: string[], fresh: boolean}>}
   */
  async readAll(range, householdId) {
    return this.#readLog(this._base(householdId), this._dates(householdId), range);
  }
  async findAll(householdId) {
    return (await Promise.all(this._dates(householdId).map((date) => this.findByDate(date, householdId)))).flat();
  }
  _dates(householdId) {
    // Throws when the folder is there but cannot be listed. A missing one is no
    // runs: a new household has none (`readAll` knows the runs it saw before).
    return listSubdirectories(this._base(householdId)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  }
}
