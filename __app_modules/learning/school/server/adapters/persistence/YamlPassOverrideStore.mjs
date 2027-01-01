/**
 * YamlPassOverrideStore — mid-period pass-criteria overrides (plan W3-2):
 * `school/plans/pass-overrides.yml` `{overrides: {unitId: percent}, history}`.
 * The one consumer is `CloseSessionOutcome` (effective passing percent =
 * override ?? the unit's authored `passing.percent`); authored curriculum
 * stays untouched — an override is data, reversible, and audited.
 */
import { saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { isRecord } from '#system/utils/canonicalJson.mjs';
import { readPlan } from './planningRecords.mjs';

const validPercent = value => Number.isInteger(value) && value >= 1 && value <= 100;

export class YamlPassOverrideStore {
  #configService; #logger; #writeChain = Promise.resolve();

  constructor({ configService, logger = console } = {}) {
    if (!configService?.getHouseholdPath) throw new Error('YamlPassOverrideStore requires configService');
    this.#configService = configService;
    this.#logger = logger;
  }

  #file() { return this.#configService.getHouseholdPath('school/plans/pass-overrides.yml'); }

  #read(forUpdate = false) {
    return readPlan(this.#file(), raw => isRecord(raw.overrides) && Object.values(raw.overrides).every(validPercent), {
      logger: this.#logger, event: 'school.pass-overrides.file-corrupt', forUpdate,
    });
  }

  /** The edit trail, oldest first (admin advocacy #9). */
  history() { return this.#read()?.history ?? []; }

  all() { return this.#read()?.overrides ?? {}; }

  percentFor(unitId) {
    const value = this.all()[unitId];
    return Number.isInteger(value) ? value : null;
  }

  async set(unitId, percent, { editedBy = null, at = new Date().toISOString() } = {}) {
    if (percent !== null && !validPercent(percent)) throw new Error('Invalid pass percentage');
    const queued = this.#writeChain.then(() => {
      const current = this.#read(true);
      const overrides = { ...current?.overrides };
      if (percent === null) delete overrides[unitId];
      else overrides[unitId] = percent;
      const history = [...(current?.history ?? []), { at, editedBy, unitId, percent }];
      saveYamlToPathAtomic(this.#file(), { ...current, overrides, history }, { noRefs: true, preserveMode: true });
      this.#logger.info?.('school.pass-override.set', { unitId, percent, editedBy });
    });
    this.#writeChain = queued.catch(() => {});
    return queued;
  }
}

export default YamlPassOverrideStore;
