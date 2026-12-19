import { programUnitId } from './assignedProgramPlan.mjs';
import { inProgressSegments, activeProgressPosition } from '../../../../../__capabilities/printing/server/progress.mjs';

const DONE = ['written', 'reported', 'oral'];

// One "Pages" row: a workbook page is finished once every target on it is done.
function pageProgress(targets) {
  const pages = new Map();
  for (const t of targets) {
    const key = t.location.book + ' ' + t.location.page;
    pages.set(key, (pages.get(key) ?? true) && DONE.includes(t.status));
  }
  const total = pages.size;
  if (!total) return [];
  const completed = [...pages.values()].filter(Boolean).length;
  const inProgress = inProgressSegments({ completed, total, currentComplete: false });
  return [{
    scope: 'course',
    label: 'Pages',
    measures: 'page',
    completed,
    total,
    inProgress,
    position: activeProgressPosition({ completed, total, inProgress }),
  }];
}

export class GuidedLessonProgramLauncher {
  id = 'guided-lesson';
  surface = 'portal';
  locationHint = 'on the school screen';
  entryAction = null;
  replayable = false;
  saturdayCatchUp = false;

  constructor({ service, grants, donow }) {
    Object.assign(this, { service, grants, donow });
  }

  async status({ userId, programInstance: courseId }) {
    const scope = { learnerId: userId, courseId };
    await this.service.scope(scope);
    const { done, activeMs, issues, targets = [], title, lessons = [], next } = await this.service.report(scope);
    const error = issues.length > 0;
    const upcoming = targets.find(t => t.id === next);
    const lesson = lessons.find(l => l.id === upcoming?.lessonId);
    return {
      enrolled: true,
      error,
      doneToday: done,
      // Daily caps do not retire a course. Unavailable recordings remain pending
      // in the report without preventing a return to the original schedule.
      terminal: !error && targets.length > 0 && targets.every(t =>
        DONE.includes(t.status) || (t.status === 'pending' && !!t.pendingMedia)),
      score: null,
      progressLabel: error ? 'Lesson unavailable' : done ? 'Done' : activeMs ? 'In progress' : 'Ready',
      obligationProgress: error ? null : { completed: done ? 1 : 0, total: 1 },
      servedWork:
        done && activeMs > 0
          ? [{ unitId: programUnitId(this.id, courseId), title: 'Guided lesson' }]
          : [],
      description: !error && upcoming
        ? `Open your ${upcoming.location.book} to page ${upcoming.location.page}.`
        : null,
      context: error ? null : { course: { id: courseId, title }, ...(lesson ? { unit: lesson } : {}) },
      progress: error ? [] : pageProgress(targets),
    };
  }

  // The admin door (/school/go/<learner>/guided-lesson/<course>) names only
  // the course, so the unit is the course's own; a code names it explicitly.
  async issueLaunchTarget({ userId: learnerId, programInstance: courseId, unitId }) {
    unitId ??= courseId ? programUnitId(this.id, courseId) : null;
    if (!courseId || unitId !== programUnitId(this.id, courseId))
      throw Error('Invalid lesson assignment');
    await this.service.scope({ learnerId, courseId });
    const guidedGrant = this.grants.issue({ learnerId, courseId, unitId });
    return { kind: 'program', program: this.id, learnerId, courseId, guidedGrant };
  }

  async launch({ userId, corpusId }) {
    if (!this.donow) return { decision: 'failed', message: 'The school screen is unavailable.' };
    const unitId = programUnitId(this.id, corpusId);
    const target = await this.issueLaunchTarget({ userId, programInstance: corpusId, unitId });
    return this.donow.dispatch({
      surface: this.surface,
      action: { target },
      learnerId: userId,
      requestedBy: 'school-program',
      ref: unitId,
      programId: this.id,
      force: 'never_ask',
    });
  }
}
