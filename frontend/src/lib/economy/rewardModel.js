// School keeps only the selected learner's results in its opening snapshot.
export function personalRewards(rewards, id) {
  const profile = rewards?.personal?.[id];
  if (!profile) return null;
  return {
    ...profile, legacy: rewards.legacy,
    contests: rewards.gems.map(({ id: rule, label, state, holders, color, prize }) => ({
      id: rule, label, state, color, prize, mine: holders.includes(id), shared: holders.length > 1,
    })),
  };
}

export const rewardNumber = value => Number.isFinite(value)
  ? value.toLocaleString('en-US', { maximumFractionDigits: 6 }) : '—';

export function rewardCounts(profile) {
  const metals = ['bronze', 'silver', 'gold'].map(key => profile.medallions?.[key]);
  const complete = profile.goals.filter(goal => goal.state === 'earned').length;
  return [
    ['silver', 'Silver', profile.silver, 'Earned this week'],
    ['gold', 'Gold', profile.gold, 'In the bank now'],
    ['gems', 'Gems', profile.gems.length, 'Contest wins'],
    ['pearls', 'Pearls', profile.legacy ? null : profile.pearls, profile.legacy ? `${complete} goals met` : 'Personal goals'],
    ['medallions', 'Medallions', metals.every(Number.isFinite) ? metals.reduce((a,b) => a + b, 0) : null, 'Sheet music'],
    ['trophies', 'Trophies', profile.trophyUnavailable ? null : profile.trophies.length, 'Milestones'],
  ];
}
