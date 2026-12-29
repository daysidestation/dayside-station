/**
 * Reconciles Fitness-owned attempt facts into School's work-session ledger.
 *
 * Closing a lesson from a verdict takes several stored steps: the dispatch and
 * assessed events, the learning evidence, the outcome and the reward. Each one is
 * safe to repeat, and each call does only what is still missing, so a failure
 * anywhere is finished by the next call with the same `assessmentId`. The next
 * call comes from a repeated submission, from the retry below, or from `resume()`
 * at the next start, because Fitness keeps offering a verdict until it is
 * acknowledged here.
 */
import { createEvent, reduceSession } from "../domain/sessions/sessionEvents.mjs";

const MINUTE = 60_000;
const RETRY_DELAYS_MS = [MINUTE, 5 * MINUTE, 30 * MINUTE];

export class FitnessSchoolAssessmentBridge {
  #realtime; #sessions; #curriculum; #close; #evidence; #attempts; #clock; #logger; #setTimer; #clearTimer;
  #unsubscribers = []; #turns = new Map(); #retry = null; #failures = 0;

  /**
   * @param {{pendingAssessments: Function, acknowledgeAssessment: Function}|null} [deps.attempts]
   *   Fitness's record of the verdicts School has not closed yet. Without it a
   *   verdict is closed when it arrives and a failure is only finished by a
   *   repeated submission.
   */
  constructor({ realtime, sessions, curriculum, closeSessionOutcome, evidenceRepository = null, attempts = null,
    clock = () => new Date(), logger = console,
    // Injected timers (apps-no-global-timers); the defaults are the real ones.
    setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
    if (!realtime?.onFitnessActivityAccepted || !realtime?.onFitnessActivityAssessed || !sessions || !curriculum || !closeSessionOutcome) {
      throw new Error('FitnessSchoolAssessmentBridge requires realtime, sessions, curriculum and closeSessionOutcome');
    }
    this.#realtime = realtime; this.#sessions = sessions; this.#curriculum = curriculum;
    this.#close = closeSessionOutcome; this.#evidence = evidenceRepository; this.#attempts = attempts;
    this.#clock = clock; this.#logger = logger; this.#setTimer = setTimer; this.#clearTimer = clearTimer;
  }

  /** Listen, and finish what an earlier run left open. Resolves when that is done. */
  start() {
    if (this.#unsubscribers.length) return Promise.resolve();
    this.#unsubscribers.push(
      this.#realtime.onFitnessActivityAccepted((payload) => this.#turn(payload, () => this.#accepted(payload))
        .catch((error) => this.#failed('accepted', payload, error))),
      this.#realtime.onFitnessActivityAssessed((payload) => this.#turn(payload, () => this.#assessed(payload))
        .catch((error) => { this.#failed('assessed', payload, error); this.#scheduleRetry(); })),
    );
    return this.resume();
  }

  stop() {
    this.#unsubscribers.splice(0).forEach((unsubscribe) => unsubscribe?.());
    if (this.#retry !== null) this.#clearTimer(this.#retry);
    this.#retry = null;
  }

  /** Finish every verdict Fitness still holds as undelivered. Never throws. */
  async resume() {
    if (!this.#attempts?.pendingAssessments) return;
    let failed = false;
    try {
      for (const { fact, tracked } of await this.#attempts.pendingAssessments()) {
        try {
          // eslint-disable-next-line no-await-in-loop
          await this.#turn(fact, () => (tracked ? this.#assessed(fact) : this.#reconcileUntracked(fact)));
        } catch (error) {
          failed = true;
          this.#failed('resume', fact, error);
        }
      }
    } catch (error) {
      failed = true;
      this.#failed('resume', null, error);
    }
    if (failed) this.#scheduleRetry();
    else this.#failures = 0;
  }

  #scheduleRetry() {
    if (!this.#attempts?.pendingAssessments || this.#retry !== null || !this.#unsubscribers.length) return;
    const delay = RETRY_DELAYS_MS[this.#failures];
    if (delay === undefined) return; // the next start tries again
    this.#failures += 1;
    this.#retry = this.#setTimer(() => { this.#retry = null; return this.resume(); }, delay);
    this.#retry?.unref?.();
  }

  /** One fact at a time for each work session. */
  async #turn(payload, step) {
    const key = payload?.workSessionId ?? null;
    const turn = (this.#turns.get(key) ?? Promise.resolve()).then(step);
    const tail = turn.catch(() => {});
    this.#turns.set(key, tail);
    try {
      return await turn;
    } finally {
      if (this.#turns.get(key) === tail) this.#turns.delete(key);
    }
  }

  async #accepted(payload) {
    const checked = await this.#check(payload);
    if (!checked || checked.state.state !== 'created') return;
    const built = createEvent({
      type: 'external_activity_dispatched', at: payload.acceptedAt ?? this.#clock().toISOString(),
      sessionId: payload.workSessionId, provider: payload.provider,
      attemptId: payload.workSessionId, courseRevision: payload.courseRevision,
      policyRevision: payload.policyRevision,
    });
    if (built.errors.length) throw new Error(built.errors.join('; '));
    await this.#sessions.appendEvent(payload.workSessionId, built.event);
    this.#logger.info?.('school.external-activity.dispatched', { sessionId: payload.workSessionId, learnerId: payload.learnerId });
  }

  async #assessed(payload) {
    const checked = await this.#check(payload);
    if (!checked) return;
    if (checked.state.state === 'abandoned') { await this.#acknowledge(payload); return; }
    if (checked.state.state === 'created') await this.#accepted({ ...payload, acceptedAt: payload.assessedAt });
    let state = await this.#read(payload);
    if (state.state === 'external_activity_dispatched') {
      const built = createEvent({
        type: 'external_activity_assessed', at: payload.assessedAt ?? this.#clock().toISOString(),
        sessionId: payload.workSessionId, provider: payload.provider,
        assessmentId: payload.assessmentId, courseRevision: payload.courseRevision,
        policyRevision: payload.policyRevision, result: payload.result, measures: payload.observations,
      });
      if (built.errors.length) throw new Error(built.errors.join('; '));
      await this.#sessions.appendEvent(payload.workSessionId, built.event);
      state = await this.#read(payload);
    }
    // From here on only this verdict's own session may be continued.
    if (state.externalActivity?.assessmentId !== payload.assessmentId) {
      this.#logger.warn?.('school.external-activity.assessment-mismatch', {
        sessionId: payload.workSessionId, state: state.state, assessmentId: payload.assessmentId,
      });
      return;
    }
    await this.#recordEvidence(payload, checked.unit);
    if (this.#unsettled(state)) {
      const closed = await this.#close.execute({ sessionId: payload.workSessionId });
      if (closed?.status === 'unavailable') throw new Error(closed.message ?? 'the lesson could not be closed');
      if (closed?.reward?.skipReason === 'economy_error') throw new Error('the reward could not be paid');
    }
    await this.#acknowledge(payload);
    this.#logger.info?.('school.external-activity.assessed', {
      sessionId: payload.workSessionId, learnerId: payload.learnerId,
      assessmentId: payload.assessmentId, result: payload.result,
    });
  }

  /** No outcome yet, or a pass whose reward step has not been recorded. */
  #unsettled(state) {
    return !state.outcome || (state.outcome.result === 'passed' && !state.rewardTxn);
  }

  /**
   * A verdict from before Fitness recorded its publications. When School has the
   * outcome, it arrived: note that, and pay nothing. Otherwise name it and leave
   * it for a person, because the verdict itself may rest on the older scoring.
   */
  async #reconcileUntracked(payload) {
    const state = await this.#read(payload);
    if (state.outcome && state.externalActivity?.assessmentId === payload.assessmentId) {
      await this.#acknowledge(payload);
      return;
    }
    this.#logger.warn?.('school.external-activity.unreconciled', {
      sessionId: payload.workSessionId, assessmentId: payload.assessmentId, state: state.state ?? null,
    });
  }

  async #acknowledge(payload) {
    await this.#attempts?.acknowledgeAssessment?.({
      workSessionId: payload.workSessionId, assessmentId: payload.assessmentId,
    });
  }

  async #read(payload) { return reduceSession(await this.#sessions.readEvents(payload.workSessionId)); }

  async #check(payload) {
    if (!payload?.workSessionId || payload.provider !== 'fitness') return null;
    const state = await this.#read(payload);
    if (!state.sessionId || state.learnerId !== payload.learnerId || state.unitId !== payload.unitId) return null;
    const unit = await this.#curriculum.getUnit(state.unitId);
    // A dispatched session is judged by the revisions it was dispatched with: a
    // course edited while the learner was riding must not strand the lesson.
    const expected = state.externalActivity ?? unit?.activity;
    if (unit?.activity?.provider !== 'fitness'
      || expected.courseRevision !== payload.courseRevision
      || expected.policyRevision !== payload.policyRevision) {
      this.#logger.warn?.('school.external-activity.revision-mismatch', { sessionId: payload.workSessionId });
      return null;
    }
    return { state, unit };
  }

  async #recordEvidence(payload, unit) {
    if (!this.#evidence?.appendEvidence) return;
    try {
      await this.#evidence.appendEvidence({
        schema: 'school.learning-evidence/v1', evidenceId: payload.assessmentId,
        learnerId: payload.learnerId, occurredAt: payload.assessedAt,
        verification: 'verified',
        activity: { id: payload.assessmentId, kind: 'fitness_activity', assessmentId: payload.assessmentId,
          graded: true, action: 'complete' },
        learning: { subjectId: unit.subject, courseId: unit.courseId, unitId: unit.module, lessonId: unit.unitId },
        measures: payload.observations ?? { engagements: 1 },
        source: { surface: 'garage-fitness', transport: 'external-assessment' },
      });
    } catch (error) {
      // Already recorded under this ID, before the unit was filed elsewhere. The first record stands.
      if (error?.code !== 'LEARNING_EVIDENCE_CONFLICT') throw error;
      this.#logger.warn?.('school.external-activity.evidence-kept', { sessionId: payload.workSessionId, assessmentId: payload.assessmentId });
    }
  }
  #failed(stage, payload, error) {
    this.#logger.warn?.('school.external-activity.bridge-failed', { stage, sessionId: payload?.workSessionId, error: error.message });
  }
}

export default FitnessSchoolAssessmentBridge;
