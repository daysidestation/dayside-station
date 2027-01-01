// Offline read port for the School layout fixtures.
export function useRewards({ learnerId }) {
  return { view: {
    learnerId, mode: 'live', week: '2026-12-28', actions: ['earnings.history'],
    learners: [{ learnerId, name: learnerId }], wallet: { available: 24 }, period: { earned: 37 },
    goals: [{ ruleId: 'reading', activity: 'story-read', label: 'Read a story on four different days',
      progress: 3, target: 4, unit: 'days', state: 'pending', awardedAmount: 0, offeredAmount: 1, value: 1 }],
    contests: Array.from({ length: 13 }, (_, index) => ({
      contestId: 'contest-' + index, label: ['Most rings', 'Personal best improvement', 'Chess'][index % 3],
      activity: ['rings', 'ring-improved', 'chess-level'][index % 3], stone: 'Emerald', color: '#2e9e5b',
      value: 3, eligibility: { maxPerUser: null, cooldownWeeks: 1, requireTwo: false },
      status: 'pending', standings: [], holderIds: [], contenderIds: [], leaderIds: [],
    })),
  } };
}

export const useRewardState = options => ({ ...useRewards(options), events: [], resetKey: null });

// Signed in as nobody: the result reviews stay away.
export const useRewardIdentity = () => null;
