import { getLinkStatsIfPresent, loadYamlForUpdate, readYamlFromPath, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { isRecord } from '#system/utils/canonicalJson.mjs';
import { readSchoolRecord } from './readSchoolRecord.mjs';

// Older decisions predate timestamps. The ID and operation are sufficient
// to match those decisions to their retractions.
const isDecision = row => isRecord(row) && typeof row.exceptionId === 'string' && row.exceptionId.trim()
  && ['applied', 'retracted'].includes(row.operation);

/** Append-only curriculum exception ledger. */
export class YamlCurriculumExceptionStore {
  #configService; #logger; #writeChain = Promise.resolve();
  constructor({ configService, logger = console } = {}) {
    if (!configService?.getHouseholdPath) throw new Error('YamlCurriculumExceptionStore requires configService');
    this.#configService = configService;
    this.#logger = logger;
  }
  #file() { return this.#configService.getHouseholdPath('school/records/curriculum-exceptions.yml'); }
  async list() {
    const file = this.#file();
    const raw = readSchoolRecord('curriculum exceptions', () =>
      getLinkStatsIfPresent(file) ? readYamlFromPath(file) : []);
    if (!Array.isArray(raw) || !raw.every(isDecision)) {
      this.#logger.error?.('school.curriculum-exceptions.invalid', {
        code: 'YAML_WRONG_SHAPE', file: 'curriculum-exceptions.yml',
      });
      return Array.isArray(raw) ? raw.filter(isDecision) : [];
    }
    return raw;
  }
  async append(record) {
    const run = () => {
      if (!isDecision(record)) throw new Error('Invalid curriculum exception');
      // list() tolerates a non-list for display. Appends need the entire ledger.
      const { value: records = [] } = readSchoolRecord('curriculum exceptions',
        () => loadYamlForUpdate(this.#file(), rows => Array.isArray(rows) && rows.every(isDecision)));
      records.push(structuredClone(record));
      // Atomic replacement: #writeChain already stops two appends racing, but
      // a truncate-then-write still exposes a reader (or a crash) to a
      // half-written ledger.
      saveYamlToPathAtomic(this.#file(), records, { noRefs: true, preserveMode: true });
      return structuredClone(record);
    };
    const queued = this.#writeChain.then(run); this.#writeChain = queued.catch(() => {}); return queued;
  }
  async active() {
    return this.activeAsOf(null);
  }

  /**
   * The exceptions in force at an instant: applied before `untilIso`, and not
   * retracted before it. `null` is "now" — every record counts, which is what
   * `active()` has always answered. A past-day replay passes the end of that
   * day's window, so an exception granted on Thursday does not re-colour
   * Tuesday, and one retracted on Friday still counted on Wednesday.
   *
   * `applied` rows carry `decidedAt`, `retracted` rows `retractedAt`
   * (`ManageCurriculumException`). A record with no readable stamp is treated as always in force: the ledger
   * predates the stamp, and dropping it would silently revoke an excuse.
   */
  async activeAsOf(untilIso = null) {
    const records = await this.list();
    const untilMs = untilIso == null ? null : Date.parse(untilIso);
    const before = (record) => {
      if (untilMs == null || !Number.isFinite(untilMs)) return true;
      const at = Date.parse(record?.decidedAt ?? record?.retractedAt ?? record?.at ?? '');
      return !Number.isFinite(at) || at < untilMs;
    };
    const retracted = new Set(records
      .filter((record) => record.operation === 'retracted' && before(record))
      .map((record) => record.exceptionId));
    return records.filter((record) => record.operation === 'applied' && before(record)
      && !retracted.has(record.exceptionId));
  }
}

export default YamlCurriculumExceptionStore;
