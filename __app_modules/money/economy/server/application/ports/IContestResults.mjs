/**
 * Who won each week's contests, written down once, before anyone is paid.
 *
 * Every payment and display of a decided contest reads this record, so a
 * score that arrives late cannot pay the same contest's gem to someone else.
 * A record is never changed or removed here. A week is named by its Monday.
 *
 * @interface IContestResults
 */
export class IContestResults {
  /** Recorded study Mondays used to catch up late weekly awards. */
  async weeks() { throw new Error('IContestResults.weeks must be implemented'); }

  /**
   * The week's recorded contests, by rule id; `{}` when none were recorded.
   * A record that exists but cannot be read throws: it must never read as
   * "not decided yet".
   * @param {string} monday - YYYY-MM-DD
   * @returns {Promise<Record<string, {winners: string[], at: string, contest?: string}>>}
   */
  // eslint-disable-next-line no-unused-vars
  async week(monday) { throw new Error('IContestResults.week must be implemented'); }

  /**
   * Record a contest's winners unless it already has a record: under this rule,
   * or, when `contest` is given (`gemContestOf`), under any rule that recorded
   * the same contest that week. Answers the stored record either way, with the
   * rule it stands under, so the caller must compare both with its own.
   * An empty Gem result requires separate Silver winners.
   * @param {{week: string, ruleId: string, contest?: string|null, gemLimit?: number, prize?: object, silverWinners?: string[], winners: string[]}} args
   * @returns {Promise<{ruleId: string, winners: string[], at: string, contest?: string}>}
   */
  // eslint-disable-next-line no-unused-vars
  async decide(args) { throw new Error('IContestResults.decide must be implemented'); }
}

export default IContestResults;
