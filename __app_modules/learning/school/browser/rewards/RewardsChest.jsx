import { RewardChest, RewardCeremonies, useRewards } from '../../../../../frontend/src/lib/economy/RewardCollection.jsx';
import './RewardsChest.scss';

export { CHEST_OPEN_MS } from '../../../../../frontend/src/lib/economy/RewardCollection.jsx';

export function personalRewards(learnerId) {
  return { audience: 'personal', context: 'all', learnerId };
}

const NO_SOUND = ['', 'none'];
const typed = value => (typeof value === 'string' ? value.trim() : null);

export default function RewardsChest({ learnerId, name, onOpen, onBeginOpening, disabled, paused, coinCeremony }) {
  const options = personalRewards(learnerId);
  const { view, loading } = useRewards(options);
  return <>
    <span className="school-rewards-trigger" onClickCapture={event => {
      const button = event.currentTarget.querySelector('button');
      if (disabled || button.getAttribute('aria-disabled') === 'true') return;
      // A touch on Safari need not focus its button. Both dialog hosts restore it.
      button.focus({ preventScroll: true });
      onBeginOpening?.();
    }}>
      <RewardChest name={name} available={view?.wallet?.available} loading={loading} onOpen={onOpen} disabled={disabled} />
    </span>
    <RewardCeremonies surfaceId="school-board" presentation="toast" paused={paused}
      muted={coinCeremony?.volume === 0 || coinCeremony?.sound === false || NO_SOUND.includes(typed(coinCeremony?.sound)?.toLowerCase())}
      sound={typed(coinCeremony?.sound) || undefined} volume={coinCeremony?.volume}
      options={{ ...options, learners: view?.learners, mode: view?.mode, enabled: coinCeremony?.enabled !== false }} />
  </>;
}
