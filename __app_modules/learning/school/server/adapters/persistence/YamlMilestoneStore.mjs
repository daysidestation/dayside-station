/**
 * YamlMilestoneStore — expected-progress targets (plan W3-3):
 * `school/plans/milestones.yml` `{milestones, history}`. Planner-scale
 * whole-list replace (the assignments posture); statuses are DERIVED by
 * `GetMilestoneStatuses` on every read, never stored.
 */
import { saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { planRows, readPlan } from './planningRecords.mjs';

export class YamlMilestoneStore {
  #configService; #logger; #writeChain = Promise.resolve();

  constructor({ configService, logger = console } = {}) {
    if (!configService?.getHouseholdPath) throw new Error('YamlMilestoneStore requires configService');
    this.#configService = configService;
    this.#logger = logger;
  }

  #file() { return this.#configService.getHouseholdPath('school/plans/milestones.yml'); }

  #read(forUpdate = false) {
    return readPlan(this.#file(), raw => planRows(raw.milestones), {
      logger: this.#logger, event: 'school.milestones.file-corrupt', forUpdate,
    });
  }

  list() { return structuredClone(this.#read()?.milestones ?? []); }

  historyLength() { return this.#read()?.history?.length ?? 0; }

  /** The edit trail, oldest first (admin advocacy #9): who replaced milestones, when. */
  history() {
    return (this.#read()?.history ?? []).map(({ at, editedBy, milestones }) => ({ at, editedBy, count: (milestones ?? []).length }));
  }

  async replace(milestones, { editedBy = null, at = new Date().toISOString() } = {}) {
    return this.#write(() => milestones, { editedBy, at });
  }

  /**
   * Learner-scoped replace INSIDE the write chain (M3 review): the
   * read-merge happens in the same chained closure as the write, so two
   * teachers saving different learners cannot lose each other's edit.
   */
  async replaceForLearner(learnerId, rows, { editedBy = null, at = new Date().toISOString() } = {}) {
    return this.#write(current => [
      ...current.filter(m => m.learnerId !== learnerId), ...rows,
    ], { editedBy, at });
  }

  #write(nextFrom, { editedBy, at }) {
    const queued = this.#writeChain.then(() => {
      const current = this.#read(true);
      const milestones = nextFrom(current?.milestones ?? []);
      if (!planRows(milestones)) throw new Error('Invalid milestones');
      const history = [...(current?.history ?? []), { at, editedBy, milestones }];
      saveYamlToPathAtomic(this.#file(), { ...current, milestones, history }, { noRefs: true, preserveMode: true });
      this.#logger.info?.('school.milestones.replaced', { editedBy, count: milestones.length });
    });
    this.#writeChain = queued.catch(() => {});
    return queued;
  }
}

export default YamlMilestoneStore;
