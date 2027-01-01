/**
 * YamlAcademicPeriodStore — the periods config→data promotion (teacher-console
 * plan W3-1): `<dataDir>/household/school/plans/periods.yml` holding
 * `{periods, history}`. Until the FIRST successful write the store serves the
 * injected fallback (the boot-validated `ConfiguredAcademicPeriodSource`)
 * verbatim — no silent migration; a household that never edits keeps its
 * config-era calendar untouched. Reads are sync (the consumers — GET /periods,
 * GetReportCard's period resolution — are sync over a tiny file).
 */
import path from 'path';
import { saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { planRows, readPlan } from './planningRecords.mjs';
import { validateAcademicPeriod } from '../../domain/progress/learningProgress.mjs';

export function validatePeriodList(raw) {
  if (!Array.isArray(raw)) throw new Error('periods must be an array');
  const seen = new Set();
  return raw.map((entry, index) => {
    const candidate = { schema: 'school.academic-period/v1', ...entry };
    const result = validateAcademicPeriod(candidate, { path: `periods[${index}]` });
    if (result.errors.length) throw new Error(result.errors.join('; '));
    if (seen.has(result.period.periodId)) throw new Error(`periods[${index}]: duplicate periodId '${result.period.periodId}'`);
    seen.add(result.period.periodId);
    return result.period;
  }).map((period, _i, all) => {
    // Runtime-writable now (the editor makes periodId free text), so a
    // dangling parent is a real hazard the boot path never had to face.
    if (period.parentPeriodId && !all.some((p) => p.periodId === period.parentPeriodId)) {
      throw new Error(`period '${period.periodId}' names missing parent '${period.parentPeriodId}'`);
    }
    // Same-KIND overlap refusal (admin advocacy #15): two semesters sharing
    // an instant makes narrowest-wins a coin flip and double-counts the
    // boundary. Different kinds nest by design (a semester inside a year).
    for (const other of all) {
      if (other === period || other.kind !== period.kind) continue;
      if (period.startsAt < other.endsAt && other.startsAt < period.endsAt) {
        throw new Error(`period '${period.periodId}' overlaps '${other.periodId}' (both kind '${period.kind}')`);
      }
    }
    return period;
  });
}

export class YamlAcademicPeriodStore {
  #configService; #fallback; #logger; #writeChain = Promise.resolve();

  constructor({ configService, fallback = null, logger = console } = {}) {
    if (!configService?.getHouseholdPath) throw new Error('YamlAcademicPeriodStore requires configService');
    this.#configService = configService;
    this.#fallback = fallback;
    this.#logger = logger;
  }

  #file() { return path.join(this.#configService.getHouseholdPath('school/plans'), 'periods.yml'); }

  #read(forUpdate = false) {
    return readPlan(this.#file(), raw => planRows(raw.periods), {
      logger: this.#logger, event: 'school.periods.file-corrupt', forUpdate,
    });
  }

  listPeriods() {
    const current = this.#read();
    return current ? structuredClone(current.periods) : this.#fallback?.listPeriods?.() ?? [];
  }

  /** The edit trail, oldest first (admin advocacy #9): who replaced the periods, when. */
  history() {
    return (this.#read()?.history ?? []).map(({ at, editedBy, periods }) => ({ at, editedBy, count: (periods ?? []).length }));
  }

  historyLength() { return this.#read()?.history?.length ?? 0; }

  getPeriod(periodId) {
    return structuredClone(this.listPeriods().find((p) => p.periodId === periodId) ?? null);
  }

  async replacePeriods(periods, { editedBy = null, at = new Date().toISOString() } = {}) {
    const validated = validatePeriodList(periods);
    const queued = this.#writeChain.then(() => {
      const current = this.#read(true);
      const history = [...(current?.history ?? []), { at, editedBy, periods: validated }];
      saveYamlToPathAtomic(this.#file(), { ...current, periods: validated, history }, { noRefs: true, preserveMode: true });
      this.#logger.info?.('school.periods.replaced', { editedBy, count: validated.length });
    });
    this.#writeChain = queued.catch(() => {});
    await queued;
    return validated;
  }
}

export default YamlAcademicPeriodStore;
