/**
 * YamlAttestationLog — teacher attestation overrides (spec D2):
 * `school/records/attestations.yml`, APPEND-ONLY `{id, at, attestedBy,
 * learnerId, unitId, reason}`. Its own evidence kind: it unlocks gates
 * (planner/milestones treat an attested unit as passed) but never
 * masquerades as an engine grade — the report card does not read it.
 * Corrupt-file posture per the M3 rule: reads warn, writes refuse, atomic.
 */
import { saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { assertLogEntry, readSchoolLog } from './schoolLogDocument.mjs';

export class YamlAttestationLog {
  #configService; #logger; #writeChain = Promise.resolve();

  constructor({ configService, logger = console } = {}) {
    if (!configService?.getHouseholdPath) throw new Error('YamlAttestationLog requires configService');
    this.#configService = configService;
    this.#logger = logger;
  }

  #file() { return this.#configService.getHouseholdPath('school/records/attestations.yml'); }

  #read(file) {
    const document = readSchoolLog(file);
    if (!document) this.#logger.error?.('school.attestations.file-corrupt', { file });
    return document;
  }

  list({ learnerId = null, includeRetracted = false } = {}) {
    const entries = this.#read(this.#file())?.entries ?? [];
    if (includeRetracted) {
      // The withdrawn record, visible (admin advocacy #13): every non-retraction
      // row, annotated with who withdrew it and when — 'what was retracted'
      // used to be answerable only by reading YAML off the volume.
      const byTarget = new Map(entries.filter((e) => e.kind === 'retraction').map((e) => [e.retracts, e]));
      const all = entries.filter((e) => e.kind !== 'retraction').map((e) => {
        const r = byTarget.get(e.id);
        return r ? { ...e, retracted: true, retractedBy: r.by ?? null, retractedAt: r.at ?? null } : { ...e, retracted: false };
      });
      const scoped = learnerId ? all.filter((e) => e.learnerId === learnerId) : all;
      return scoped;
    }
    const retracted = new Set(entries.filter((e) => e.kind === 'retraction').map((e) => e.retracts));
    const liveEntries = entries.filter((e) => e.kind !== 'retraction' && !retracted.has(e.id));
    return learnerId ? liveEntries.filter((e) => e.learnerId === learnerId) : liveEntries;
  }

  /**
   * Append-only correction (advocacy B15): a retraction entry names the id
   * it retracts; `list()` folds them out. Nothing is ever edited or deleted
   * — the eraser is itself a record.
   */
  async retract(entryId, { by = null, at = new Date().toISOString() } = {}) {
    return this.append({ id: `ret_${entryId}`, kind: 'retraction', retracts: entryId, by, at });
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
        throw new Error(`attestations.yml exists but cannot be read — restore it before recording (${file})`);
      }
      saveYamlToPathAtomic(file, { ...current, entries: [...current.entries, entry] }, { noRefs: true });
      this.#logger.info?.('school.attestation.recorded', { id: entry.id, learnerId: entry.learnerId, unitId: entry.unitId });
    });
    this.#writeChain = run;
    await run;
    return entry;
  }
}

export default YamlAttestationLog;
