// Show each newly earned reward once, with a single card for a shared win.
import { useEffect, useMemo, useRef, useState } from 'react';
import RewardIcon from '../RewardIcon.jsx';
import getLogger from '@/lib/logging/Logger.js';
import './RewardCeremony.scss';

function caption(award) {
  if (award.goalOnly) return 'Goal complete!';
  if (award.type === 'medallions') return 'Medallion earned!';
  if (award.type === 'trophies') return 'New trophy!';
  if (award.type === 'pearls') return award.count === 1 ? 'Pearl earned!' : `+${award.count} pearls`;
  if (award.holders?.length > 1) return 'Shared win!';
  return award.type === 'gems' ? 'Won it!' : '';
}

const MAX_CARDS = 4;

export function rewardCeremonyDurationMs(cards) {
  return Math.min(10000, 5000 + 1500 * Math.max(0, (cards || 1) - 1));
}

function Face({ id, name }) {
  const [failed, setFailed] = useState(false);
  const initials = (name || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  if (failed || !id) return <span className="reward-ceremony__face reward-ceremony__face--fallback">{initials}</span>;
  return <img className="reward-ceremony__face" src={`/api/v1/static/img/users/${id}`} alt="" onError={() => setFailed(true)} />;
}

export default function RewardCeremony({ awards = [], surface, contained = false, onShow = null, onDone }) {
  const log = useMemo(() => getLogger().child({ component: 'reward-ceremony' }), []);
  const doneRef = useRef(false);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const shown = awards.slice(0, MAX_CARDS);
  const finish = (reason) => {
    if (doneRef.current) return;
    doneRef.current = true;
    log.info('reward-ceremony.dismissed', { surface, reason });
    onDoneRef.current?.(reason);
  };

  useEffect(() => {
    log.info('reward-ceremony.shown', { surface, awards: awards.map((a) => `${a.learnerId}:${a.ruleId ?? a.categoryId}:${a.kind}`) });
    try { onShow?.(awards); } catch { /* a sound that cannot play is not a failed ceremony */ }
    const timer = setTimeout(() => finish('timeout'), rewardCeremonyDurationMs(shown.length));
    // Capture phase, consumed: the screen underneath also listens.
    const onKey = (e) => {
      if (e.key === 'Enter' || e.key === 'Escape' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); finish('key'); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => { clearTimeout(timer); window.removeEventListener('keydown', onKey, true); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      className={`reward-ceremony${contained ? ' reward-ceremony--contained' : ''}`}
      role="status"
      aria-live="polite"
      onPointerDown={() => finish('tap')}
      data-testid="reward-ceremony"
    >
      <div className="reward-ceremony__cards">
        {shown.map((a) => (
          <div key={`${a.learnerId}:${a.categoryId}:${a.ruleId ?? ''}`} className={`reward-ceremony__card is-${a.kind}`}>
            <div>{a.holders?.length > 1 ? a.holders.map(id => <Face key={id} id={id} name={id} />) : <Face id={a.learnerId} name={a.name} />}</div>
            <RewardIcon type={a.type} metal={a.metal} className="reward-ceremony__gem" color={a.color} size="5.5rem" label={`${a.label} ${a.type.slice(0, -1)}`} />
            <span className="reward-ceremony__name">{a.name}</span>
            <span className="reward-ceremony__label">{a.label}</span>
            <span className="reward-ceremony__kind">
              {caption(a)}{a.type !== 'pearls' && a.count > 1 ? ` ×${a.count}` : ''}
            </span>
          </div>
        ))}
      </div>
      {awards.length > MAX_CARDS && <div className="reward-ceremony__more">+{awards.length - MAX_CARDS} more on the rewards board</div>}
    </div>
  );
}
