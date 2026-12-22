import path from 'path';
import { ensureDir, fileSignature, listDirsMatching, listYamlFiles, loadYamlSafe, saveYaml } from '#system/utils/FileIO.mjs';

// Reflex Ball runs: fitness/log/reflex-ball/<date>/<runId>.yml in the
// household folder, one file per run (the Skyline games' layout), plus
// index.yml beside the date folders: each player's top runs, so the board
// never reads every run. Parsed runs are kept per file signature.
const MAX_PARSED = 4_096;

export class YamlReflexBallRunDatastore {
  #parsed = new Map();

  constructor({ configService } = {}) {
    if (!configService) throw new Error('YamlReflexBallRunDatastore requires configService');
    this.configService = configService;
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
  /** Rewrite a stored run (a parent's verification). */
  async update(record, householdId) {
    const file = this._file(record, householdId);
    saveYaml(file, record);
    this.#parsed.delete(`${file}.yml`);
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
    const dir = path.join(this._base(householdId), date);
    return listYamlFiles(dir).map((id) => this.#load(path.join(dir, id))).filter(Boolean);
  }
  /** The day's run files that `findByDate` leaves out because they are not readable YAML. */
  async findUnread(date, householdId) {
    const dir = path.join(this._base(householdId), date);
    return listYamlFiles(dir).filter((id) => !this.#load(path.join(dir, id)));
  }
  async findAll(householdId) {
    return (await Promise.all(this._dates(householdId).map((date) => this.findByDate(date, householdId)))).flat();
  }
  #load(base) {
    const file = `${base}.yml`;
    const signature = fileSignature(file);
    const hit = this.#parsed.get(file);
    if (signature && hit?.signature === signature) return structuredClone(hit.record);
    const record = loadYamlSafe(base);
    this.#parsed.delete(file);
    if (!signature || !record) return record || null;
    this.#parsed.set(file, { signature, record: structuredClone(record) });
    while (this.#parsed.size > MAX_PARSED) this.#parsed.delete(this.#parsed.keys().next().value);
    return record;
  }
  _dates(householdId) {
    return listDirsMatching(this._base(householdId), /^\d{4}-\d{2}-\d{2}$/);
  }
}
