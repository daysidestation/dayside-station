// A restricted audience can see a joint result without learning the other
// names. Never turn a hidden result into an invitation to claim an open Gem.
export function visibleContest(row, visible) {
  const holderIds = row.holderIds.filter(visible);
  const contenderIds = row.contenderIds.filter(visible);
  const leaderIds = row.leaderIds.filter(visible);
  const hidden = row.status === 'won' ? !holderIds.length
    : row.status === 'pending' && !contenderIds.length && (row.contenderIds.length || (row.leaderIds.length && !leaderIds.length));
  return {
    ...row, holderIds, contenderIds, leaderIds,
    ...(hidden ? { redacted: true } : {}),
    status: hidden ? 'unknown' : row.status,
    tied: !hidden && (row.tied ?? (row.holderIds.length || row.contenderIds.length) > 1),
    standings: row.standings.filter(entry => visible(entry.learnerId)),
  };
}
