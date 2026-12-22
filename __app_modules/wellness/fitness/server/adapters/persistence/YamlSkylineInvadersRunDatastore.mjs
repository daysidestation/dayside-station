import path from 'path';
import { ensureDir, listSubdirectories, listYamlFiles, loadYamlSafe, saveYaml } from '#system/utils/FileIO.mjs';
import { createParsedRunLoader } from './parsedRunFiles.mjs';

export class YamlSkylineInvadersRunDatastore {
  #load = createParsedRunLoader();

  constructor({ configService } = {}) {
    if (!configService) throw new Error('YamlSkylineInvadersRunDatastore requires configService');
    this.configService = configService;
  }
  _base(householdId) { return this.configService.getHouseholdPath('fitness/log/skyline-invaders', householdId); }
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
  /** The run files of the days `from` to `to` that the listings leave out because they are not readable YAML. */
  async findUnread({ from, to }, householdId) {
    return this._dates(householdId).filter((date) => date >= from && date <= to).flatMap((date) => {
      const dir = path.join(this._base(householdId), date);
      return listYamlFiles(dir).filter((id) => !this.#load(path.join(dir, id)));
    });
  }
  async findAll(householdId) {
    return (await Promise.all(this._dates(householdId).map((date) => this.findByDate(date, householdId)))).flat();
  }
  _dates(householdId) {
    // Throws when the folder cannot be listed: "could not read" is never "no runs".
    return listSubdirectories(this._base(householdId)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  }
}
