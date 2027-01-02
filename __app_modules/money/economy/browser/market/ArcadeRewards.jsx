import { useCallback, useEffect, useState } from 'react';
import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import { SkeletonText } from '#frontend/lib/ui/Skeleton.jsx';
import { useBankRead } from '../bank/useBankRead.js';
import { RewardCollection } from '../rewards/RewardCollection.jsx';
import { useRewards } from '../rewards/useRewards.js';
import { marketApi } from './marketApi.js';
import { useMarketIntent } from './useMarketIntent.js';

export function ArcadeRewards({ learnerId, paidPlay = true }) {
  const { view, error, loading, refresh } = useRewards(learnerId
    ? { context: 'arcade', learnerId }
    : { context: 'arcade', audience: 'household' });
  const shown = { interaction: 'display', context: 'arcade', layout: 'inline', sections: ['wallet', 'goals', 'contests'] };
  if (!view && loading) return <RewardCollection loading learner={learnerId ? { id: learnerId } : null} {...shown} />;
  if (!view || view.mode === 'off') return <p role="status">Rewards unavailable</p>;
  const stale = error || view.freshness?.fresh === false;
  const personal = paidPlay && learnerId && view.learnerId === learnerId && view.actions.includes('earnings.history');
  return <>
    {personal && !stale && Number.isFinite(view.wallet?.available) &&
      <GameTime key={learnerId} person={learnerId} available={view.wallet.available} refresh={refresh} />}
    <RewardCollection view={view} error={stale} {...shown} />
  </>;
}

function GameTime({ person, available, refresh }) {
  const read = useCallback(() => marketApi.arcadeQuote(person), [person]);
  const { data, outcome, reload } = useBankRead(read);
  return (
    <DataSlot componentId="GameTime" regionId="price" name="game price" outcome={outcome}
      placeholder={GamePriceShape} onRetry={reload} style={{ minHeight: '12em' }}>
      {data && <Purchase person={person} available={available} refresh={refresh} quote={data} />}
    </DataSlot>
  );
}

function GamePriceShape() {
  return (
    <div aria-hidden="true">
      <p><SkeletonText width="80%" /></p>
      <SkeletonText width="40%" />
      <p><SkeletonText width="90%" /></p>
    </div>
  );
}

function Purchase({ person, available, refresh, quote }) {
  const [expired, setExpired] = useState(false);
  const { start, phase, error } = useMarketIntent({ cancelOnUnmount: true });
  useEffect(() => {
    const ttl = Date.parse(quote.expiresAt) - Date.now();
    if (!(ttl > 0)) { setExpired(true); return; }
    const timer = setTimeout(() => setExpired(true), ttl);
    return () => clearTimeout(timer);
  }, [quote]);

  const { amount, units, offer, currency, expiresAt, outcome, message } = quote;
  if (phase === 'done') return <p role="status">Game time added. Choose a game to play.</p>;
  if (phase === 'opening' || phase === 'waiting') return <p role="status">Touch the reader to confirm {units} minutes for {amount} Silver.</p>;
  const reason = error?.message || (expired || phase === 'expired' ? 'Price expired. Reopen to check again.'
    : outcome !== 'allow' ? message || 'Game time unavailable.'
    : available < amount ? 'Not enough Silver.' : null);
  const purchase = async () => {
    if (!(Date.parse(expiresAt) > Date.now())) return setExpired(true);
    const completed = await start({ owner: person, action: 'purchase', offer, currency,
      details: { arcadeQuote: { amount, units, expiresAt } } });
    if (completed.state !== 'cancelled') refresh();
  };
  return <div>
    {reason ? <p role="status">{reason}</p> : <>
      <p>Press → to focus Buy, then select to request confirmation.</p>
      <button type="button" data-arcade-action onClick={purchase}>Buy {units} minutes for {amount} Silver</button>
      <p>At this price, {available} Silver covers about {Math.floor(available / amount) * units} minutes before play limits.</p>
    </>}
  </div>;
}
