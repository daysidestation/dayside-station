import { useRewards } from '../../../../../../../frontend/src/lib/economy/RewardCollection.jsx';
import { piecePearlOffered } from './passageRail.js';

export default function usePiecePearlOffer({ userId, enabled }) {
  const learnerId = enabled && userId !== 'guest' ? userId : null;
  const { view } = useRewards({ learnerId, context: 'piano' });
  return piecePearlOffered(view, learnerId);
}
