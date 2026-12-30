import { validateSyllabus } from "../domain/curriculum/syllabus.mjs";
import { assertNotStale } from "./usecases/staleSaveGuard.mjs";
import { ValidationError } from '#domains/core/errors/index.mjs';

/** Teacher-gated syllabus validation and persistence workflow. */
export class SyllabusManagementService {
  constructor({ store, teacherGate, curriculum, clock }) {
    Object.assign(this, { store, teacherGate, curriculum, clock });
  }

  get(id) { return this.store.get(id); }
  list() { return this.store.list(); }

  async save({ raw, editedBy, baseUpdatedAt }) {
    this.teacherGate.assert({ userId: editedBy, action: 'syllabus.put', context: { syllabusId: raw?.syllabusId } });
    const works = await this.curriculum.listWorks();
    const courseIds = new Set(works.map((work) => work.work).filter(Boolean));
    const profileIds = new Set(Object.keys(works.find((work) => work.work === raw?.courseId)?.profiles ?? {}));
    const { errors, syllabus } = validateSyllabus(
      { schema: 'school.syllabus/v1', ...raw },
      { courseIds, profileIds },
    );
    if (errors.length) {
      const error = new ValidationError(errors.join('; '));
      error.status = 400;
      throw error;
    }
    // Preserve native and future fields from storage, never arbitrary request
    // metadata. A title edit must not normalize away planner-specific values.
    const current = await this.store.get(syllabus.syllabusId);
    assertNotStale(current, baseUpdatedAt, 'The syllabi');
    const retained = { ...current };
    for (const key of ['schedule', 'timingTemplate', 'weekend', 'weekendFrom']) {
      delete retained[key];
      if (current?.[key] && JSON.stringify(raw[key]) === JSON.stringify(current[key])) syllabus[key] = current[key];
    }
    return this.store.put({ ...retained, ...syllabus, editedBy, updatedAt: this.clock().toISOString() });
  }

  archiveGuarded({ syllabusId, archivedBy }) {
    this.teacherGate.assert({ userId: archivedBy, action: 'syllabus.archive', context: { syllabusId } });
    return this.store.archive(syllabusId, { archivedBy, at: this.clock().toISOString() });
  }
}

export default SyllabusManagementService;
