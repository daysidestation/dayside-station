/**
 * The one coin figure a shared School screen shows: a learner's gold. A pure
 * ledger fold. It never carries the wallet's spend session or the history.
 *
 * @param {object|null} economyService - read by duck typing; School imports no economy code
 * @returns {{gold: (learnerId: string) => Promise<number|null>}|null}
 */
export function createBoardCoinsPort(economyService) {
  if (typeof economyService?.peekBalance !== 'function') return null;
  return {
    async gold(learnerId) {
      if (typeof economyService.hasUser === 'function' && !economyService.hasUser(learnerId)) return null;
      const { gold } = await economyService.peekBalance(learnerId) ?? {};
      return Number.isFinite(gold) ? gold : null;
    },
  };
}
