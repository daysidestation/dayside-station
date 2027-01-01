/**
 * YamlReassignmentLog — the evidence-reassignment audit trail (Task 12,
 * debt M5): `school/records/reassignments.yml`, APPEND-ONLY
 * `{at, fromLearnerId, toLearnerId, day, assessmentId, moved, reassignedBy}`.
 * Written best-effort by `ReassignEvidence` AFTER the move already
 * succeeded — the move itself is already provenance-stamped in the moved
 * events; this is the separate, queryable trail admin advocacy #9 asked
 * for. Unlike the attestation/teacher-notes logs, there is deliberately no
 * retraction machinery here: an audit trail records what happened and is
 * never itself edited or erased. Corrupt-file posture per the M3 rule:
 * reads warn and degrade to empty, writes refuse, all writes atomic.
 */
import { saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { assertLogEntry, readSchoolLog } from './schoolLogDocument.mjs';

export class YamlReassignmentLog {
  #configService; #logger; #writeChain = Promise.resolve();

  constructor({ configService, logger = console } = {}) {
    if (!configService?.getHouseholdPath) throw new Error('YamlReassignmentLog requires configService');
    this.#configService = configService;
    this.#logger = logger;
  }

  #file() { return this.#configService.getHouseholdPath('school/records/reassignments.yml'); }

  #read(file) {
    const document = readSchoolLog(file);
    if (!document) this.#logger.error?.('school.reassignments.file-corrupt', { file });
    return document;
  }

  list({ learnerId = null } = {}) {
    const entries = this.#read(this.#file())?.entries ?? [];
    if (!learnerId) return entries;
    return entries.filter((e) => e.fromLearnerId === learnerId || e.toLearnerId === learnerId);
  }

  async append(entry) {
    // The stored chain swallows prior failures (final-review F2): one
    // rejected append must not wedge every later one for the process
    // lifetime. Each caller still awaits `run` and sees its own failure.
    const run = this.#writeChain.catch(() => {}).then(() => {
      assertLogEntry(entry);
      const file = this.#file();
      const current = this.#read(file);
      if (!current) {
        throw new Error(`reassignments.yml exists but cannot be read — restore it before recording (${file})`);
      }
      saveYamlToPathAtomic(file, { ...current, entries: [...current.entries, entry] }, { noRefs: true });
      this.#logger.info?.('school.reassignment.recorded', {
        fromLearnerId: entry.fromLearnerId, toLearnerId: entry.toLearnerId, assessmentId: entry.assessmentId,
      });
    });
    this.#writeChain = run;
    await run;
    return entry;
  }
}

export default YamlReassignmentLog;
