/**
 * SettleScreenQuiz — a lesson answered on the screen finishes its lesson.
 *
 * A card or ticket can offer "Answer on the screen". The quiz it opens records
 * every answer in the learner's attempt log, but the lesson is a WORK SESSION
 * with its own history, and the card, the agenda and the day's completion all
 * read that history. This use case carries the finished quiz across: the same
 * `submitted -> graded` pair and the same `CloseSessionOutcome` a scanned card
 * goes through (`RecordCardScanOutcome`), with `transport: 'screen'`.
 *
 * `link` decides whether a quiz may settle a session at all. The browser names
 * the session, so nothing it says is taken on trust: the session must belong
 * to that learner, and its lesson must use that question bank. A quiz that
 * does not qualify still opens and still records its answers; it is practice.
 */
import { reduceSession, createEvent } from "../../domain/sessions/sessionEvents.mjs";
import { resolvePassingPercent } from "../passBar.mjs";

/** States a screen quiz may finish the lesson from. */
const OPEN = new Set(['created', 'media_completed']);

export class SettleScreenQuiz {
  #curriculum; #sessions; #reviewQueue; #close; #remediation; #passOverrides; #assignments; #clock; #logger;
  /** Work session id -> its running close, so "Try again" never overtakes it. */
  #closing = new Map();
  /** Work session ids being graded now: a last answer sent twice settles once. */
  #settling = new Set();

  constructor({
    curriculum, sessions, closeSessionOutcome, reviewQueue = null, openRemediation = null,
    passOverrides = null, assignments = null, clock = () => new Date(), logger = console,
  } = {}) {
    if (!curriculum || !sessions || !closeSessionOutcome) {
      throw new Error('SettleScreenQuiz requires curriculum, sessions and closeSessionOutcome');
    }
    this.#curriculum = curriculum;
    this.#sessions = sessions;
    this.#close = closeSessionOutcome;
    this.#reviewQueue = reviewQueue;
    this.#remediation = openRemediation;
    this.#passOverrides = passOverrides;
    this.#assignments = assignments;
    this.#clock = clock;
    this.#logger = logger;
  }

  /**
   * The work session this quiz will finish, or null when it is only practice.
   * Trying again after a failed quiz opens the lesson's next attempt, the same
   * one the card's own retry button opens.
   */
  async link({ workSessionId = null, learnerId = null, bankId = null } = {}) {
    if (typeof workSessionId !== 'string' || !workSessionId || !learnerId || !bankId) return null;
    await this.#closing.get(workSessionId);
    let state = await this.#read(workSessionId);
    if (state.remediation) state = await this.#read(state.remediation.newSessionId);
    const unit = state.sessionId ? await this.#curriculum.getUnit(state.unitId) : null;
    // A card course decides for itself which questions finish it.
    const refused = !unit || state.learnerId !== learnerId || unit.bank !== bankId
      || unit.practice || state.practiceAssessment || unit.checkpointAssessment === true;
    if (refused) {
      this.#logger.warn?.('school.screen-quiz.not-linked', { workSessionId, learnerId, bankId, state: state.state ?? null });
      return null;
    }
    if (OPEN.has(state.state)) return state.sessionId;
    if (state.state === 'outcome_recorded' && state.outcome?.result === 'needs_remediation' && this.#remediation) {
      const opened = await this.#remediation.execute({ sessionId: state.sessionId });
      return opened?.newSessionId ?? null;
    }
    return null;
  }

  /**
   * @param {{workSessionId: string, answers: Array<{itemId: string, prompt?: string,
   *   given: unknown, correct: boolean, attemptId: string}>}} args - one row per
   *   question in the bank, in bank order
   * @returns {Promise<{sessionId: string, percent: number, passingPercent: number|null, passed: boolean|null}|null>}
   */
  async execute({ workSessionId, answers = [] } = {}) {
    if (this.#settling.has(workSessionId)) return null;
    this.#settling.add(workSessionId);
    try { return await this.#settle({ workSessionId, answers }); }
    finally { this.#settling.delete(workSessionId); }
  }

  async #settle({ workSessionId, answers }) {
    const state = await this.#read(workSessionId);
    if (!OPEN.has(state.state) || !answers.length) return null;
    const { sessionId, learnerId, unitId } = state;
    const at = this.#clock().toISOString();
    const unit = await this.#curriculum.getUnit(unitId);

    await this.#append(sessionId, { type: 'submitted', at, transport: 'screen' });
    await this.#reviewQueue?.enqueue(answers.map((row, index) => ({
      sessionId, itemId: row.itemId, learnerId, unitId, reason: 'machine', given: row.given,
      prompt: row.prompt ?? null, questionNumber: index + 1, rubric: null, enqueuedAt: at,
      verdict: row.correct ? 'correct' : 'incorrect', gradedBy: 'engine', gradedAt: at, attemptId: row.attemptId,
    })));

    const correctCount = answers.filter((row) => row.correct).length;
    const percent = Math.round((correctCount / answers.length) * 10000) / 100;
    const bar = await resolvePassingPercent({
      passOverrides: this.#passOverrides, assignments: this.#assignments, learnerId, unit: unit ?? { unitId },
    });
    const passingPercent = typeof bar === 'number' ? bar : null;
    await this.#append(sessionId, {
      type: 'graded', at, percent, correctCount, totalCount: answers.length,
      attemptIds: answers.map((row) => row.attemptId),
      missedItemIds: answers.filter((row) => !row.correct).map((row) => row.itemId),
      ...(passingPercent !== null ? { passingPercent } : {}),
    });
    this.#logger.info?.('school.screen-quiz.graded', { sessionId, learnerId, unitId, percent, passingPercent });

    // The close can wait on a printer. The grade is recorded, so the learner's
    // last answer is not held up for it.
    const closing = Promise.resolve(this.#close.execute({ sessionId }))
      .catch((error) => this.#logger.error?.('school.screen-quiz.close-failed', { sessionId, error: error?.message ?? String(error) }))
      .finally(() => this.#closing.delete(sessionId));
    this.#closing.set(sessionId, closing);

    return { sessionId, percent, passingPercent, passed: passingPercent === null ? null : percent >= passingPercent };
  }

  async #read(sessionId) { return reduceSession(await this.#sessions.readEvents(sessionId)); }

  async #append(sessionId, fields) {
    const { errors, event } = createEvent({ ...fields, sessionId });
    if (errors.length) throw new Error(`SettleScreenQuiz: could not record ${fields.type}: ${errors.join('; ')}`);
    await this.#sessions.appendEvent(sessionId, event);
  }
}

export default SettleScreenQuiz;
