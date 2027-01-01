/**
 * Handle Quiz Answer Use Case
 * @module journalist/usecases/HandleQuizAnswer
 *
 * Coordinates recording a quiz answer and advancing to next question.
 */

import { tryQueueOperation } from '../services/optionalMessageQueue.mjs';

/**
 * Handle quiz answer use case
 */
export class HandleQuizAnswer {
  #recordQuizAnswer;
  #advanceToNextQuizQuestion;
  #messageQueueRepository;
  #logger;

  constructor(deps) {
    if (!deps.recordQuizAnswer) throw new Error('recordQuizAnswer is required');
    if (!deps.advanceToNextQuizQuestion) throw new Error('advanceToNextQuizQuestion is required');

    this.#recordQuizAnswer = deps.recordQuizAnswer;
    this.#advanceToNextQuizQuestion = deps.advanceToNextQuizQuestion;
    this.#messageQueueRepository = deps.messageQueueRepository;
    this.#logger = deps.logger || console;
  }

  /**
   * Execute the use case
   * @param {Object} input
   * @param {string} input.chatId
   * @param {string} input.messageId
   * @param {string} input.questionUuid
   * @param {string|number} input.answer
   * @param {string} [input.queueUuid] - Optional queue item UUID
   */
  async execute(input) {
    const { chatId, messageId, questionUuid, answer, queueUuid } = input;

    this.#logger.debug?.('quiz.handleAnswer.start', { chatId, questionUuid });

    try {
      // The answer must be recorded independently of any delivery receipt.
      const recordResult = await this.#recordQuizAnswer.execute({
        chatId,
        questionUuid,
        answer,
      });

      let skipQueue = recordResult.skipped === true;
      if (!skipQueue && queueUuid && this.#messageQueueRepository) {
        const receipt = await tryQueueOperation(this.#logger, 'markSent',
          () => this.#messageQueueRepository.markSent(queueUuid, messageId, chatId));
        skipQueue = !receipt.ok;
      }

      const advanceResult = await this.#advanceToNextQuizQuestion.execute({
        chatId,
        messageId,
        ...(input.responseContext ? { responseContext: input.responseContext } : {}),
        ...(skipQueue ? { skipQueue: true } : {}),
      });

      this.#logger.info?.('quiz.handleAnswer.complete', {
        chatId,
        questionUuid,
        action: advanceResult.action,
      });

      return {
        success: true,
        answerUuid: recordResult.answerUuid,
        nextAction: advanceResult.action,
        advanceResult,
      };
    } catch (error) {
      this.#logger.error?.('quiz.handleAnswer.error', { chatId, error: error.message });
      throw error;
    }
  }
}

export default HandleQuizAnswer;
