import { saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { assertLogEntry, readSchoolLog } from './schoolLogDocument.mjs';

/** Append-only, study-day-scoped program obligation bypass ledger. */
export class YamlProgramDayBypassStore {
  #configService; #writeChain = Promise.resolve();
  constructor({ configService } = {}) {
    if (!configService?.getHouseholdPath) throw new Error('YamlProgramDayBypassStore requires configService');
    this.#configService = configService;
  }
  #file() { return this.#configService.getHouseholdPath('school/records/program-day-bypasses.yml'); }

  /** Missing file (nothing has ever been excused) reads as an empty ledger. */
  async list() {
    return readSchoolLog(this.#file(), { flat: true }) ?? [];
  }

  async append(record) {
    const run = () => {
      assertLogEntry(record);
      const file = this.#file();
      const records = readSchoolLog(file, { flat: true });
      if (!records) throw new Error('program-day-bypasses.yml cannot be read — restore it before recording');
      records.push(structuredClone(record));
      saveYamlToPathAtomic(file, records, { noRefs: true });
      return structuredClone(record);
    };
    const queued = this.#writeChain.then(run);
    this.#writeChain = queued.catch(() => {});
    return queued;
  }

  async active() {
    const records = await this.list();
    const retracted = new Set(records.filter((r) => r.operation === 'retracted').map((r) => r.bypassId));
    return records.filter((r) => r.operation === 'applied' && !retracted.has(r.bypassId));
  }

  /** The active bypass (if any) for one learner + program + study day. */
  async activeFor({ learnerId, programId, studyDate }) {
    const active = await this.active();
    return active.find((r) => r.learnerId === learnerId && r.programId === programId && r.studyDate === studyDate) ?? null;
  }
}

export default YamlProgramDayBypassStore;
