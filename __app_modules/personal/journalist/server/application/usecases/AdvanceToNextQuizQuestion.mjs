/**
 * Advance to Next Quiz Question Use Case
 * @module journalist/usecases/AdvanceToNextQuizQuestion
 *
 * Advances to the next quiz question or transitions to journaling.
 */

import { tryQueueOperation } from '../services/optionalMessageQueue.mjs';

function canAsk(item, chatId) {
  if (!item?.uuid || !item.foreignKey?.quiz || (item.chatId && item.chatId !== chatId)) return false;
  if (typeof item.isSent === 'function' && item.isSent()) return false;
  if (typeof item.queuedMessage !== 'string' || !item.queuedMessage.trim()) return false;
  const rows = item.choices;
  return Array.isArray(rows) && rows.every(row => Array.isArray(row) && row.length > 0
    && row.every(choice => typeof choice === 'string' && choice.trim()))
    && new Set(rows.flat().map(choice => choice.trim())).size >= 2;
}

/**
 * Advance to next quiz question use case
 */
export class AdvanceToNextQuizQuestion {
  #messagingGateway;
  #messageQueueRepository;
  #journalEntryRepository;
  #initiateJournalPrompt;
  #logger;

  constructor(deps) {
    if (!deps.messagingGateway) throw new Error('messagingGateway is required');

    this.#messagingGateway = deps.messagingGateway;
    this.#messageQueueRepository = deps.messageQueueRepository;
    this.#journalEntryRepository = deps.journalEntryRepository;
    this.#initiateJournalPrompt = deps.initiateJournalPrompt;
    this.#logger = deps.logger || console;
  }

  /**
   * Get messaging interface (prefers responseContext for DDD compliance)
   * @private
   */
  #getMessaging(responseContext, chatId) {
    if (responseContext) {
      return responseContext;
    }
    return {
      sendMessage: (text, options) => this.#messagingGateway.sendMessage(chatId, text, options),
      updateMessage: (msgId, updates) => this.#messagingGateway.updateMessage(chatId, msgId, updates),
      deleteMessage: (msgId) => this.#messagingGateway.deleteMessage(chatId, msgId),
    };
  }

  /**
   * Execute the use case
   * @param {Object} input
   * @param {string} input.chatId
   * @param {string} input.messageId - Current quiz message ID to update/delete
   * @param {boolean} [input.skipQueue] - Return to journaling after a skipped answer or failed receipt
   * @param {Object} [input.responseContext] - Bound response context for DDD-compliant messaging
   */
  async execute(input) {
    const { chatId, messageId, responseContext } = input;

    const messaging = this.#getMessaging(responseContext, chatId);

    this.#logger.debug?.('quiz.advance.start', { chatId, messageId });

    try {
      const canEdit = typeof (responseContext ?? this.#messagingGateway).updateMessage === 'function';
      if (this.#messageQueueRepository && !input.skipQueue && canEdit) {
        const queue = await tryQueueOperation(this.#logger, 'loadUnsentQueue',
          () => this.#messageQueueRepository.loadUnsentQueue(chatId));
        const next = queue.ok && queue.value.find(item => canAsk(item, chatId));
        if (next) {
          await messaging.updateMessage(messageId, {
            text: `📋 ${next.queuedMessage}`,
            choices: next.choices,
            foreignKey: next.foreignKey,
          });
          const receipt = await tryQueueOperation(this.#logger, 'markSent',
            () => this.#messageQueueRepository.markSent(next.uuid, messageId, chatId));
          if (receipt.ok) {
            const questionUuid = next.foreignKey.quiz;
            this.#logger.info?.('quiz.advance.nextQuestion', { chatId, questionUuid });
            return { success: true, action: 'next_question', questionUuid };
          }
        }
      }

      // Remove a question without a saved receipt so it cannot invite repeat taps.
      try {
        await messaging.deleteMessage(messageId);
      } catch (e) {
        // Ignore delete errors
      }

      // Initiate journal prompt if available
      if (this.#initiateJournalPrompt) {
        const result = await this.#initiateJournalPrompt.execute({ chatId, responseContext });

        this.#logger.info?.('quiz.advance.transitionToJournal', { chatId });

        return {
          success: true,
          action: 'transition_to_journal',
          journalResult: result,
        };
      }

      this.#logger.info?.('quiz.advance.complete', { chatId, action: 'quiz_complete' });

      return {
        success: true,
        action: 'quiz_complete',
      };
    } catch (error) {
      this.#logger.error?.('quiz.advance.error', { chatId, error: error.message });
      throw error;
    }
  }
}

export default AdvanceToNextQuizQuestion;
