import { rewardChanges } from '../rewardCeremony.js';

export const rewardSnapshot = (board, previous = null) => rewardChanges(previous, board).snapshot;

export function rewardAwards(previous, board) {
  const result = rewardChanges(previous, board);
  return board.mode === 'live' ? result : { awards: [], snapshot: result.snapshot };
}
