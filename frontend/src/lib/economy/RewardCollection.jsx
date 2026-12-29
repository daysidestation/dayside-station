import { useEffect, useRef } from 'react';
import { RewardCollection as WeeklyRewardCollection } from '../../../../__app_modules/money/economy/browser/public.mjs';
import RewardIcon from './RewardIcon.jsx';
import { rewardCounts, rewardNumber } from './rewardModel.js';
import { formatMeasure } from './formatMeasure.js';
import './RewardCollection.scss';

// School consumes the frontend bridge because Economy already depends on its study calendar.
export { TreasureChest, CHEST_OPEN_MS, RewardChest, useRewards, RewardCeremonies } from '../../../../__app_modules/money/economy/browser/public.mjs';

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
    <span><b>{label}</b><small>{contest.prize && `${contest.prize.name} · ${contest.prize.gold} Gold · `}{caption}{people && ` · ${people}`}</small></span>
  </>;
  return <div className="reward-collection__contest" data-mine={mine} data-state={state} data-cursor={cursor} ref={ref}>
    {names ? <button type="button" aria-expanded={expanded} onClick={onToggle}>{content}<span aria-hidden="true">{expanded ? '−' : '+'}</span></button> : <div>{content}</div>}
    {expanded && <ol>{standings.length ? standings.map(s => <li key={s.learnerId}>
      <span>{names[s.learnerId]}</span><b>{formatMeasure(s.value, unit)}</b>
    </li>) : <li>{state === 'unknown' ? 'Scores unavailable' : 'No scores yet'}</li>}</ol>}
  </div>;
}

// Older hosts still pass a profile. New hosts may supply a RewardsView or hook options.
export default function RewardCollection(props) {
  if ('view' in props || props.options) return <WeeklyRewardCollection {...props} />;
  const { profile, contests, names, cursor, expanded, onToggle, rings } = props;
  if (!profile) return <p role="status">Rewards are unavailable. Close and reopen the chest to try again.</p>;
  if (!names) return <PersonalCollection profile={profile} rings={rings} />;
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
        <h3>Personal goals{profile.pearlGold && ` · 1 Pearl = ${profile.pearlGold} Gold`}</h3>
        <div className="reward-collection__goals">
          {profile.goals.map(goal => <div key={goal.id} data-state={goal.state}>
            <RewardIcon type="pearls" size="1.5em" />
            <div><b>{goal.label}</b>
              <small>{goal.state === 'indeterminate' ? 'Unavailable' : goal.state === 'earned' && goal.amount > 0
                ? `${rewardNumber(goal.amount)} ${goal.amount <= 1 ? 'pearl' : 'pearls'}`
                : goal.progress?.need === 0 ? "No school days" : goal.progress ? `${goal.progress.have} of ${goal.progress.need} · ${goalText[goal.state]}` : goal.note || goalText[goal.state]}</small>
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

function goalStatus(goal) {
  if (goal.state === 'indeterminate') return 'Unavailable';
  if (goal.state === 'earned') return goal.amount > 0
    ? `${rewardNumber(goal.amount)} ${goal.amount <= 1 ? 'pearl' : 'pearls'}` : 'Complete';
  if (goal.progress?.need === 0) return goal.state === 'pending' ? 'Waiting for school' : 'No school days';
  if (goal.progress?.need > 0) return `${goal.progress.have} of ${goal.progress.need}`;
  return goal.state === 'none' ? 'Not yet' : goalText[goal.state];
}

function PrizeList({ contests }) {
  return <div className="reward-personal__prizes">
    {[...new Map(contests.map(g => [g.prize.name, g.prize])).values()]
      .sort((a, b) => b.gold - a.gold).map(({ name, color, gold: value }) => {
      const events = contests.filter(g => g.prize.name === name);
      return <div key={name}>
        <RewardIcon type="gems" size="1.35em" color={color} />
        <div><b>{name}</b> · {value} Gold<small>{events.map(g => g.label).join(' · ')}</small></div>
      </div>;
    })}
  </div>;
}

function PersonalCollection({ profile, rings }) {
  const priority = g => g.state === 'earned' ? 1 : g.progress?.need === 0 ? 3 : g.progress?.have ? 0 : 2;
  const goals = [...profile.goals].sort((a, b) => priority(a) - priority(b));
  const open = profile.contests.filter(g => g.state === 'open');
  const results = profile.contests.filter(g => g.state !== 'open');
  return <div className="reward-collection reward-personal">
    <div className="reward-collection__totals">
      {rewardCounts(profile).map(([type, label, value, hint]) => <div key={type} data-type={type} title={hint}>
        <RewardIcon type={type} size="1.8em" />
        <div><strong>{rewardNumber(value)}</strong>
        <span>{type === 'gold' ? 'Gold in bank' : label}</span></div>
      </div>)}
    </div>
    {profile.legacy && <small>Earlier rules applied. {profile.goals.filter(g => g.state === 'earned').length} goals met before Pearls started.</small>}
    <div className="reward-personal__spread">
      <section>
        <h3><RewardIcon type="pearls" size="1.2em" />Personal goals
          {profile.pearlGold && <small>1 Pearl = {profile.pearlGold} Gold</small>}</h3>
        {goals.map(g => <div className="reward-personal__line" key={g.id} data-earned={g.state === 'earned'}>
          <span>{g.label}</span>
          <small>{goalStatus(g)}</small>
        </div>)}
        {!goals.length && <small>No goals this week</small>}
        {rings > 0 && <small className="reward-personal__rings">{rewardNumber(rings)} fitness rings this week</small>}
      </section>
      <section>
        <h3><RewardIcon type="gems" size="1.2em" />Weekly competitions</h3>
        {results.map(g => <div className="reward-personal__line" key={g.id} data-earned={g.mine}>
          <span>{g.label}{g.prize && <small>{g.prize.name} · {g.prize.gold} Gold{g.shared && g.state === 'won' && ' shared'}</small>}</span>
          <small>{g.state === 'won' ? !g.mine ? 'Closed' : g.shared ? 'Shared win' : 'Won'
            : g.state === 'leading' && !g.mine ? 'In play' : stateText[g.state]}</small>
        </div>)}
        {open.length > 0 && <div className="reward-personal__open">
          <b>{open.length} {open.length === 1 ? 'Gem' : 'Gems'} up for grabs</b>
          {open.every(g => g.prize) ? <PrizeList contests={open} />
            : <ul>{open.map(g => <li key={g.id}>{g.label}</li>)}</ul>}
        </div>}
        {!profile.contests.length && <small>No competitions this week</small>}
        <h3>Sheet music</h3>
        <div className="reward-personal__metals">{['bronze', 'silver', 'gold'].map(metal =>
          <span key={metal}><RewardIcon type="medallions" metal={metal} size="1.5em" />
            {metal} <b>{rewardNumber(profile.medallions?.[metal])}</b></span>)}</div>
        {profile.trophies.length > 0 && <h3>Milestones</h3>}
        {profile.trophies.map((t, i) => <div key={i} className="reward-personal__line"><span>{t.label}</span><small>{t.day}</small></div>)}
        {profile.trophyUnavailable && <small>Some milestones are unavailable.</small>}
      </section>
    </div>
  </div>;
}
