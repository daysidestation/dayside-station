import { programUnitId } from './assignedProgramPlan.mjs';

export class GuidedLessonProgramLauncher {
  id = 'guided-lesson';
  surface = 'portal';
  locationHint = 'on the school screen';
  entryAction = null;
  agendaOnly = true;
  replayable = false;
  saturdayCatchUp = false;

  constructor({ service, grants, donow }) {
    Object.assign(this, { service, grants, donow });
  }

  async status({ userId, programInstance: courseId }) {
    const scope = { learnerId: userId, courseId };
    await this.service.scope(scope);
    const { done, activeMs, issues, targets = [] } = await this.service.report(scope);
    const error = issues.length > 0;
    return {
      enrolled: true,
      error,
      doneToday: done,
      // Daily caps do not retire a course. Unavailable recordings remain pending
      // in the report without preventing a return to the original schedule.
      terminal: !error && targets.length > 0 && targets.every(t =>
        ['written', 'reported', 'oral'].includes(t.status) || (t.status === 'pending' && !!t.pendingMedia)),
      score: null,
      progressLabel: error ? 'Lesson unavailable' : done ? 'Done' : activeMs ? 'In progress' : 'Ready',
      obligationProgress: error ? null : { completed: done ? 1 : 0, total: 1 },
      servedWork:
        done && activeMs > 0
          ? [{ unitId: programUnitId(this.id, courseId), title: 'Guided lesson' }]
          : [],
    };
  }

  async issueLaunchTarget({ userId: learnerId, programInstance: courseId, unitId }) {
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
