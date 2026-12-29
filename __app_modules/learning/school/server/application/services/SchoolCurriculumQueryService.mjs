import { fingerprint } from '#system/utils/canonicalJson.mjs';
import { curriculumPosterRef } from '#apps/common/resources/publicResourceRefs.mjs';
import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';

function matches({ work, subject }, id) {
  return id === work || id === subject + '/' + work;
}

// A later open attempt has no verdict yet. Compare recorded outcomes by
// their own timestamps so an unrelated edit cannot reorder completed work.
function latestResults(rows, learnerId) {
  const results = new Map();
  const time = row => Date.parse(row.outcome?.at || row.updatedAt || row.day) || 0;
  for (const row of rows) {
    if (row.learnerId !== learnerId || !row.unitId) continue;
    const prior = results.get(row.unitId);
    if (!prior || (row.outcome && !prior.outcome)
        || (Boolean(row.outcome) === Boolean(prior.outcome) && time(row) > time(prior))) {
      results.set(row.unitId, row);
    }
  }
  return results;
}

/** Teacher-facing curriculum projections over the curriculum repository. */
export class SchoolCurriculumQueryService {
  constructor({ curriculum = null, assignments = null, sessions = null, manageCurriculumException = null } = {}) {
    this.curriculum = curriculum;
    this.assignments = assignments;
    this.sessions = sessions;
    this.manageCurriculumException = manageCurriculumException;
  }

  isConfigured() { return Boolean(this.curriculum); }
  async getCoursePoster(courseId) {
    const course = courseId.includes('/') && (await this.curriculum?.listWorks())?.find(work => matches(work, courseId));
    return this.curriculum?.getCoursePoster?.(course?.work ?? courseId) ?? null;
  }

  // `instanceId` rides along: the ladder's poster is the corpus's, one level
  // below the program, and a seam that forwards only the first argument turns
  // a poster that exists into a 404.
  async getProgramPoster(programId, instanceId = null) {
    return this.curriculum?.getProgramPoster?.(programId, instanceId) ?? null;
  }
  async instructionUnit(unitId) { return this.curriculum?.getUnit?.(unitId) ?? null; }
  async getUnit(unitId) { return this.curriculum?.getUnitSummary?.(unitId) ?? null; }

  // CurriculumAccess serves only approved units. Pin the entire normalized
  // unit even when a change leaves its public summary identical.
  async publishedMaterials() {
    const units = await this.curriculum?.listUnits();
    return units?.map(unit => ({ unitId: unit.unitId, title: unit.title, revision: fingerprint(unit) })) ?? null;
  }

  async getCourse(courseId) {
    if (!this.curriculum) return { kind: 'unconfigured' };
    const [works, units] = await Promise.all([
      this.curriculum.listWorks(), this.curriculum.listUnitSummaries(),
    ]);
    const course = works.find(work => matches(work, courseId));
    return course ? { kind: 'found', course, units: units.filter(unit => matches(course, unit.courseId)) } : { kind: 'not_found' };
  }

  async getLesson(courseId, lessonId) {
    const unit = await this.getUnit(lessonId);
    if (!unit || unit.courseId === courseId) return unit;
    const course = (await this.curriculum.listWorks()).find(work => matches(work, courseId));
    return course && matches(course, unit.courseId) ? unit : null;
  }

  async getSyllabusUnits(courseId) {
    if (!this.curriculum) return null;
    return (await this.curriculum.listUnitSummaries())
      .filter((unit) => unit.courseId === courseId)
      .sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
  }

  // The overview and lesson inspector share one status projection. Read each
  // learner's results once, regardless of the number of courses assigned.
  async courseOverview(learners) {
    if (!this.curriculum || (!this.assignments && learners.length)) return null;
    const works = await this.curriculum.listWorks();
    if (!works.length) return [];
    const courses = works.map(({ work, title, subject }) => ({
      courseId: work, title: title || work, subject: subject ?? null,
      posterUrl: curriculumPosterRef('teacher', work),
    }));
    const assigned = await Promise.all(learners.map(async ({ id, name }) => {
      const record = await this.assignments.get(id);
      if (record && record.learnerId !== id) throw new ApplicationError('School assignment mismatch');
      const ids = new Set((record?.courses ?? []).map(row => typeof row === 'string' ? row : row.courseId));
      return { id, name: name || id, ids };
    }));
    const measured = this.sessions && assigned.some(row => row.ids.size);
    const [units, exceptions] = measured ? await Promise.all([
      this.curriculum.listUnitSummaries(), this.manageCurriculumException?.list?.() ?? { active: [] },
    ]) : [[], null];
    const enrollment = await Promise.all(assigned.map(async ({ id, name, ids }) => {
      const results = measured && ids.size ? latestResults(await this.sessions.listForLearner(id), id) : null;
      return { id, name, ids, results };
    }));
    return courses.map(course => ({
      ...course,
      learners: enrollment.filter(row => row.ids.has(course.courseId) || row.ids.has(course.subject + '/' + course.courseId)).map(({ id, name, results }) => {
        const progress = results && this.projectCourse(id, { work: course.courseId, subject: course.subject }, units, results, exceptions);
        return { id, name, completed: progress?.completed ?? null, total: progress?.units?.length ?? null };
      }),
    }));
  }

  async getLearnerCourse(learnerId, courseId) {
    if (!this.curriculum || !this.sessions) return { kind: 'unconfigured' };
    const [works, units, rows, exceptionRead] = await Promise.all([
      this.curriculum.listWorks(), this.curriculum.listUnitSummaries(),
      this.sessions.listForLearner(learnerId),
      this.manageCurriculumException?.list?.() ?? { active: [] },
    ]);
    const course = works.find(work => matches(work, courseId)) ?? { work: courseId };
    return this.projectCourse(learnerId, course, units, latestResults(rows, learnerId), exceptionRead);
  }

  projectCourse(learnerId, course, units, byUnit, exceptionRead) {
    const courseUnits = units.filter(unit => matches(course, unit.courseId));
    if (!courseUnits.length) return { kind: 'not_found' };
    const projected = courseUnits.map((unit) => ({
      ...unit,
      status: (() => {
        const paused = exceptionRead.active.find((row) => row.kind === 'paused' && row.resolvedLessonIds?.includes(unit.unitId));
        if (paused) return 'paused';
        const learnerException = exceptionRead.active.find((row) => row.learnerId === learnerId
          && row.resolvedLessonIds?.includes(unit.unitId));
        return learnerException?.kind ?? (byUnit.get(unit.unitId)?.outcome?.result === 'passed' ? 'passed' : 'remaining');
      })(),
      sessionId: byUnit.get(unit.unitId)?.sessionId ?? null,
    }));
    return {
      kind: 'found', units: projected,
      completed: projected.filter((unit) => ['mastered', 'passed', 'excused', 'replaced'].includes(unit.status)).length,
    };
  }
}

export default SchoolCurriculumQueryService;
