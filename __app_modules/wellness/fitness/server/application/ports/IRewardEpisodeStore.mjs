/** Durable reward-episode claim ledger (one document per school day) and per-child in_order progress. */
export class IRewardEpisodeStore {
  async loadDay(key) { throw new Error('IRewardEpisodeStore.loadDay not implemented'); }
  async saveDay(record) { throw new Error('IRewardEpisodeStore.saveDay not implemented'); }
  async recentDays(query) { throw new Error('IRewardEpisodeStore.recentDays not implemented'); }
  async loadProgress(key) { throw new Error('IRewardEpisodeStore.loadProgress not implemented'); }
  async saveProgress(record) { throw new Error('IRewardEpisodeStore.saveProgress not implemented'); }
}
