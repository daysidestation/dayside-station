import { EntityNotFoundError } from '#domains/core/errors/EntityNotFoundError.mjs';

/** Coordinates School's legacy, catalog-learning, and flashcard session entry points. */
export class SchoolApiSessionService {
  constructor({ school, flashcards = null, openCatalogLearning = null, screenQuiz = null, logger = console }) {
    this.school = school;
    this.flashcards = flashcards;
    this.openCatalogLearning = openCatalogLearning;
    this.screenQuiz = screenQuiz;
    this.logger = logger;
  }
  async bankHealth() { await this.school.warmBanks(); return this.school.bankHealth(); }
  async listBanks(options) { await this.school.warmBanks(); return this.school.listBanks(options); }
  async listQuizRequests(options) { await this.school.warmBanks(); return this.school.listQuizRequests(options); }
  async open(input) {
    const { userId = null, bankId, mode, learning = null, purpose = null, testPlan = null, fresh = false, workSessionId = null } = input;
    if (purpose === 'flashcard_assessment') {
      if (!this.flashcards) throw new EntityNotFoundError('flashcard study', 'not configured');
      return this.flashcards.assessment({ userId, deckId: input.deckId, testPlan, learning, open: true });
    }
    if (learning !== null) {
      if (!this.openCatalogLearning) throw new EntityNotFoundError('School Catalog sessions', 'not configured');
      return this.openCatalogLearning.execute({ learnerId: userId, bankId, mode, learning, purpose, testPlan, fresh: fresh === true });
    }
    const linked = mode === 'quiz' && workSessionId
      ? await this.#lessonFor({ workSessionId, learnerId: userId, bankId }) : null;
    return this.school.openSession({ userId, bankId, mode, fresh: fresh === true, ...(linked ? { workSessionId: linked } : {}) });
  }

  /**
   * Grade one answer. The last answer of a quiz opened for a lesson also
   * finishes that lesson, and says how it went in `lesson`.
   */
  async answer(input) {
    const graded = this.school.answer(input);
    if (!this.screenQuiz) return graded;
    try {
      const finished = this.school.finishedLessonQuiz?.(input.sessionId) ?? null;
      const lesson = finished ? await this.screenQuiz.execute(finished) : null;
      return lesson ? { ...graded, lesson } : graded;
    } catch (error) {
      // The answer is recorded either way; losing it here would ask the child again.
      this.logger.error?.('school.screen-quiz.settle-failed', { sessionId: input.sessionId, error: error?.message ?? String(error) });
      return graded;
    }
  }

  async #lessonFor(args) {
    try {
      return await this.screenQuiz?.link(args) ?? null;
    } catch (error) {
      this.logger.error?.('school.screen-quiz.link-failed', { ...args, error: error?.message ?? String(error) });
      return null;
    }
  }
}

export default SchoolApiSessionService;
