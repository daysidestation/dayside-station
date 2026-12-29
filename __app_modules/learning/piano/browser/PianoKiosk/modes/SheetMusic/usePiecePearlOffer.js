import { useEffect, useState } from 'react';
import { DaysideAPI } from '../../../../../../../frontend/src/lib/api.mjs';
import getLogger from '../../../../../../../frontend/src/lib/logging/Logger.js';
import { piecePearlOffered } from './passageRail.js';

let _logger;
const logger = () => (_logger ||= getLogger().child({ component: 'piano-passage-board' }));

export default function usePiecePearlOffer({ userId, enabled }) {
  const [offer, setOffer] = useState({ userId: null, offered: false });
  useEffect(() => {
    if (!enabled || !userId || userId === 'guest') {
      setOffer({ userId: null, offered: false });
      return;
    }
    let live = true;
    DaysideAPI('api/v1/earnings/rewards').then((board) => {
      if (!live) return;
      const offered = piecePearlOffered(board, userId);
      logger().info('piano.learn.pearl-offer', { userId, offered, mode: board?.mode ?? null });
      setOffer({ userId, offered });
    }).catch((error) => {
      if (!live) return;
      logger().warn('piano.learn.pearl-offer', { userId, offered: false, error: error?.message ?? String(error) });
      setOffer({ userId, offered: false });
    });
    return () => { live = false; };
  }, [enabled, userId]);
  return enabled && offer.userId === userId && offer.offered;
}
