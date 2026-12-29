import { useEffect, useRef } from 'react';
import RewardIcon from './RewardIcon.jsx';
import { rewardCounts, rewardNumber } from './rewardModel.js';
import { formatMeasure } from './GemBoard/GemDetail.jsx';
import './RewardCollection.scss';

const stateText = { open: 'Up for grabs', unclaimed: 'Unclaimed', unknown: 'Waiting for results', leading: 'Leading', won: 'Won' };
const goalText = { earned: 'Complete', pending: 'In progress', none: 'Not reached', indeterminate: 'Unavailable' };

function Contest({ contest, names, cursor, onToggle, expanded }) {
  const { state, shared, mine, holders, color, label, standings, unit } = contest;
  const ref = useRef(null);
  useEffect(() => { if (cursor) ref.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); }, [cursor]);
  const people = state === 'unknown' ? null : holders?.map(id => names[id]).filter(Boolean).join(' & ');
  const caption = !names && !mine && ['leading', 'won'].includes(state)
    ? (state === 'won' ? 'Closed' : 'In play')
    : shared && state === 'won' ? 'Shared win' : stateText[state];
  const content = <>
    <RewardIcon type="gems" size="2em" color={color} />
    <span><b>{label}</b><small>{caption}{people && ` · ${people}`}</small></span>
  </>;
  return <div className="reward-collection__contest" data-mine={mine} data-state={state} data-cursor={cursor} ref={ref}>
    {names ? <button type="button" aria-expanded={expanded} onClick={onToggle}>{content}<span aria-hidden="true">{expanded ? '−' : '+'}</span></button> : <div>{content}</div>}
    {expanded && <ol>{standings.length ? standings.map(s => <li key={s.learnerId}>
      <span>{names[s.learnerId]}</span><b>{formatMeasure(s.value, unit)}</b>
    </li>) : <li>{state === 'unknown' ? 'Scores unavailable' : 'No scores yet'}</li>}</ol>}
  </div>;
}

export default function RewardCollection({ profile, contests, names, cursor, expanded, onToggle, rings }) {
  if (!profile) return <p role="status">Rewards are unavailable.</p>;
  return <div className="reward-collection">
    <div className="reward-collection__totals">
      {rewardCounts(profile).map(([type, label, value, hint]) => <div key={type} data-type={type}>
        <RewardIcon type={type} size="2em" />
        <strong>{rewardNumber(value)}</strong><b>{label}</b><small>{hint}</small>
      </div>)}
    </div>
    {profile.legacy && <small className="reward-collection__legacy">Earlier payout rules apply. Personal goals did not pay pearls this week.</small>}
    <h3>Weekly competitions</h3>
    <div className="reward-collection__races">
      {profile.contests.map(g => <Contest key={g.id} contest={names ? { ...g, ...contests.find(c => c.id === g.id) } : g}
        names={names} cursor={cursor === g.id} expanded={expanded === g.id} onToggle={() => onToggle(g.id)} />)}
      {!profile.contests.length && <small>No competitions this week</small>}
    </div>
    <div className="reward-collection__columns">
      <section>
        <h3>Personal goals</h3>
        <div className="reward-collection__goals">
          {profile.goals.map(goal => <div key={goal.id} data-state={goal.state}>
            <RewardIcon type="pearls" size="1.5em" />
            <div><b>{goal.label}</b>
              <small>{goal.state === 'indeterminate' ? 'Unavailable' : goal.state === 'earned' && goal.amount > 0
                ? `${rewardNumber(goal.amount)} ${goal.amount <= 1 ? 'pearl' : 'pearls'}`
                : goal.progress ? `${goal.progress.have} of ${goal.progress.need} · ${goalText[goal.state]}` : goal.note || goalText[goal.state]}</small>
              {goal.progress?.need > 0 && goal.state !== 'indeterminate' && <progress aria-label={goal.label} max={goal.progress.need} value={goal.progress.have} />}
            </div>
          </div>)}
          {!profile.goals.length && <small>No goals this week</small>}
        </div>
      </section>
      <section>
        <h3>Sheet music</h3>
        <div className="reward-collection__metals">{['bronze', 'silver', 'gold'].map(metal =>
          <div key={metal}><RewardIcon type="medallions" metal={metal} size="1.8em" />
            <b>{rewardNumber(profile.medallions?.[metal])}</b><small>{metal}</small></div>)}</div>
        <h3>Milestones</h3>
        {profile.trophies.map((t,i) => <div key={i} className="reward-collection__trophy">
          <RewardIcon type="trophies" size="1.6em" /><span><b>{t.label}</b><small>{t.category !== t.label && t.category + ' · '}{t.day}</small></span>
        </div>)}
        {profile.trophyUnavailable ? <small>Some milestones are unavailable.</small> : !profile.trophies.length && <small>No new trophies this week</small>}
        {Number.isFinite(rings) && <p className="reward-collection__rings">{rewardNumber(rings)} fitness rings this week</p>}
      </section>
    </div>
  </div>;
}
