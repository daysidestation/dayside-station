/** Durable Fitness-owned record of one School work-session attempt. */
import path from 'node:path';
import { listYamlFiles, readYamlFromPath, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';

const SAFE_ID = /^[a-z0-9][a-z0-9_-]*$/i;
const SCHEMA = 'fitness.school-attempt/v1';

export class YamlFitnessSchoolAttemptStore {
  #config; #logger; #writeChain = Promise.resolve();
  constructor({ configService, logger = console } = {}) {
    if (!configService?.getHouseholdPath) throw new Error('YamlFitnessSchoolAttemptStore requires configService');
    this.#config = configService;
    this.#logger = logger;
  }
  #root(householdId) { return this.#config.getHouseholdPath('fitness/school-attempts', householdId); }
  #file(id, householdId) { return path.join(this.#root(householdId), `${id}.yml`); }

  /**
   * The attempt, or null when there is none. A file that is there but cannot be
   * read is an error: taken for absent, the next `prepare` would write a fresh
   * attempt over a verdict.
   */
  async get(workSessionId, householdId = null) {
    if (!SAFE_ID.test(workSessionId ?? '')) return null;
    let cause = null;
    let record = null;
    try {
      record = readYamlFromPath(this.#file(workSessionId, householdId));
    } catch (error) {
      if (error?.code === 'ENOENT') return null;
      cause = error;
    }
    if (record?.schema === SCHEMA && record.workSessionId === workSessionId) return record;
    this.#logger.warn?.('fitness.school-attempt.read-failed', { workSessionId, error: cause?.message ?? 'not a School attempt record' });
    throw new InfrastructureError('The stored School Fitness attempt cannot be read', {
      code: 'SCHOOL_ATTEMPT_UNREADABLE', workSessionId,
    });
  }

  /** Every readable attempt; one that cannot be read is logged and left out. */
  async list(householdId = null) {
    const records = [];
    for (const id of listYamlFiles(this.#root(householdId))) {
      // eslint-disable-next-line no-await-in-loop
      try { records.push(await this.get(id, householdId)); } catch { /* logged by get() */ }
    }
    return records.filter(Boolean);
  }

  async put(record, householdId = null) {
    const id = record?.workSessionId;
    if (!SAFE_ID.test(id ?? '')) throw new Error(`unsafe School work-session id: ${id}`);
    const stored = structuredClone(record);
    const queued = this.#writeChain.then(async () => {
      saveYamlToPathAtomic(this.#file(id, householdId), stored, { durable: true, indent: 2, noRefs: true });
      return stored;
    });
    this.#writeChain = queued.catch(() => {});
    return queued;
  }
}

export default YamlFitnessSchoolAttemptStore;
