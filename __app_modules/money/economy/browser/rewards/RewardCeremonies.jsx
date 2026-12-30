import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import RewardIcon from './RewardIcon.jsx';
import { playCoinCue } from '@/lib/economy/coinCeremonyAudio.js';
import { Avatar } from './GemGrid.jsx';
import { useRewardEventFeed } from './useRewardEvents.js';
import { createCeremonyQueue } from './ceremonyQueue.js';
import './RewardCeremonies.scss';

const durations = { micro: 1600, toast: 2800, spotlight: 3600, stage: 4600 };
function describe({ type, amount, delta, ruleId }) {
  switch (type) {
    case 'silver.earned': return ['silver', '+' + amount + ' Silver'];
    case 'gold.received': return ['gold', '+' + amount + ' Gold'];
    case 'week.settled': return ['gold', 'Week settled · ' + amount + ' Gold'];
    case 'gem.leading': return ['gems', 'Provisional lead', true];
    case 'gem.won': return ['gems', 'Gem won'];
    case 'gem.shared': return ['gems', 'Shared win · 1 Gem'];
    case 'pearl.progressed': return ['pearls', 'Pearl progress +' + delta, true];
    case 'pearl.earned': return ['pearls', '+' + amount + (amount > 1 ? ' Pearls' : ' Pearl')];
    case 'trophy.unlocked': return ['trophies', 'Trophy unlocked'];
    case 'medallion.earned': {
      const metal = /^medallions-(gold|silver|bronze)$/.exec(ruleId)?.[1];
      return ['medallions', metal ? metal[0].toUpperCase() + metal.slice(1) + ' Medallion' : 'Medallion earned', false, metal];
    }
  }
}

function Surface({ surfaceClaims, events, options, surfaceId, presentation = 'toast', paused, muted, sound, volume }) {
  const queues = useRef(new Map());
  const [card, show] = useState(null);
  const presented = useRef(new WeakSet());
  const enabled = !options.simulation && options.enabled !== false && (options.mode ?? 'live') === 'live';
  useLayoutEffect(() => {
    if (!queues.current.has(surfaceId)) queues.current.set(surfaceId, createCeremonyQueue(options, surfaceId, surfaceClaims));
    const queue = queues.current.get(surfaceId);
    queue.accept(events, options.workoutPaid, enabled);
    show(paused ? null : queue.next());
  }, [events, options, enabled, paused, surfaceId, surfaceClaims]);

  useEffect(() => {
    if (!card || paused || !enabled) return;
    const queue = queues.current.get(surfaceId);
    if (!presented.current.has(card.cue)) {
      presented.current.add(card.cue);
      if (!muted && !describe(card)[2]) playCoinCue({ sound: sound || 'school/_ux/coin.mp3', volume });
    }
    const timer = setTimeout(() => {
      // On member expiry, recompute a grouped amount before advancing.
      if (Date.now() < card.expires) queue.finish();
      show(queue.next());
    }, Math.min(durations[presentation] ?? durations.toast, card.expires - Date.now()));
    return () => clearTimeout(timer);
  }, [card, enabled, muted, paused, presentation, sound, surfaceId, volume]);

  if (!card || paused || !enabled) return null;
  const [icon, label, provisional, metal] = describe(card);
  const learners = options.learners ?? [];
  const rule = options.rules?.find(row => row.ruleId === card.ruleId);
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  return <div className="ec-ceremony" key={card.id} role="status" aria-atomic="true"
    data-event-id={card.id} data-presentation={presentation} data-motion={reduced ? 'reduced' : 'full'}>
    <div className="ec-ceremony__card" data-provisional={!!provisional}>
      <RewardIcon type={icon} size="2.2em" color={rule?.color ?? '#8193a8'} metal={metal} />
      <div>
        <b>{label}</b>
        <small>{rule?.label ?? card.ruleId?.replaceAll('-', ' ')}</small>
      </div>
      <div className="ec-ceremony__people">
        {card.subjects.map(id => <Avatar key={id} id={id} learners={learners} />)}
      </div>
    </div>
  </div>;
}

export function RewardCeremonies({ options = {}, surfaceId, presentation, paused, muted, sound, volume }) {
  const { events, resetKey, surfaceClaims } = useRewardEventFeed(options);
  if (resetKey == null || !surfaceId) return null;
  return <Surface key={resetKey} surfaceClaims={surfaceClaims} events={events} options={options} surfaceId={surfaceId}
    presentation={presentation} paused={paused} muted={muted} sound={sound} volume={volume} />;
}
