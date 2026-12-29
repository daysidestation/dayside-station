import { SchoolButton } from '../portal/SchoolButton.jsx';
import { useEffect, useRef, useState } from 'react';
import { TreasureChest, CHEST_OPEN_MS } from '../../../../../frontend/src/lib/economy/RewardCollection.jsx';
import { pressDown } from '../shared/pressDown.js';
import './RewardsChest.scss';

export { TreasureChest, CHEST_OPEN_MS };

export default function RewardsChest({ name, onOpen, onBeginOpening = null, disabled = false }) {
  const [opening, setOpening] = useState(false);
  const pending = useRef(false);
  const timer = useRef(null);
  const openRef = useRef(onOpen);
  openRef.current = onOpen;
  useEffect(() => () => clearTimeout(timer.current), []);

  const open = () => {
    if (disabled || pending.current) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { onBeginOpening?.(); openRef.current?.(); return; }
    pending.current = true;
    onBeginOpening?.();
    setOpening(true);
    timer.current = setTimeout(() => {
      pending.current = false;
      setOpening(false);
      openRef.current?.();
    }, CHEST_OPEN_MS);
  };

  return (
    <SchoolButton variant="plain" type="button" className={`school-rewards-door${opening ? ' is-opening' : ''}`}
      aria-label={`Open ${name}'s rewards`} aria-haspopup="dialog" disabled={disabled} aria-disabled={opening || undefined} {...pressDown(open)}>
      <TreasureChest />
    </SchoolButton>
  );
}
