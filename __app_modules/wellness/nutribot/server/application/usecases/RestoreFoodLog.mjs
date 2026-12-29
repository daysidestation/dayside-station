/**
 * Restore Food Log Use Case
 * @module nutribot/usecases/RestoreFoodLog
 *
 * The reverse of an Undo (DiscardFoodLog): brings a discarded log's rows back
 * from the ledger's tombstones and marks the log accepted again. Backs the
 * ↩️ Restore button on a "Removed from food log" receipt, so a mis-tapped
 * Undo costs one tap, not a meal.
 *
 * The ledger is written first and decides what is logged. If the capture status
 * cannot be written after it, a second tap or the next nutrition sweep
 * (FoodLogReview.recover) corrects it from the ledger.
 */
export class RestoreFoodLog {
  #nutriListStore;
  #reviewService;
  #receipts;
  #logger;

  constructor(deps) {
    if (!deps.nutriListStore) throw new Error('nutriListStore is required');
    if (!deps.reviewService) throw new Error('reviewService is required');
    this.#nutriListStore = deps.nutriListStore;
    this.#reviewService = deps.reviewService;
    this.#receipts = deps.receipts || (() => null);
    this.#logger = deps.logger || console;
  }

  /**
   * @param {{userId: string, conversationId: string, logUuid: string, responseContext?: Object}} input
   * @returns {Promise<{restored: number, dates: string[]}>} `restored` 0 = nothing to restore
   */
  async execute({ userId, conversationId, logUuid, responseContext }) {
    const result = await this.#nutriListStore.restoreByLogId(userId, logUuid);
    const restored = result.items?.length || 0;
    const corrected = await this.#reconcileStatus(userId, logUuid);
    if (!restored) {
      if (corrected) await this.#receipts()?.refresh(userId, logUuid);
      this.#logger.info?.('restoreLog.nothing', { conversationId, logUuid });
      await responseContext?.sendMessage?.('Nothing to restore — that entry is already back, or no longer available.', {});
      return { restored: 0, dates: [] };
    }
    await this.#receipts()?.refresh(userId, logUuid);
    this.#logger.info?.('restoreLog.done', { conversationId, logUuid, restored, dates: result.affectedDates });
    return { restored, dates: result.affectedDates || [] };
  }

  /** Never fails the restore: the ledger rows are already back. */
  async #reconcileStatus(userId, logUuid) {
    try {
      return (await this.#reviewService.reconcileRestored({ userId, logUuid })).corrected;
    } catch (error) {
      this.#logger.warn?.('restoreLog.statusFailed', { logUuid, error: error.message });
      return false;
    }
  }
}

export default RestoreFoodLog;
