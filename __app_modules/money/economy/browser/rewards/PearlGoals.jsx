import RingIcon from '@/lib/icons/RingIcon.jsx';
import RewardIcon from './RewardIcon.jsx';
import ActivityIcon from '@/lib/icons/ActivityIcon.jsx';
import { Prize } from './GemGrid.jsx';
import { ExchangeValue, RewardAmount } from './WalletSummary.jsx';

/** Rings on each day of the ring week, Monday to Saturday. Sunday only when it has rings. */
function RingDays({ days, week }) {
  const byDay = new Map(days.map(row => [row.day, row]));
  const cells = Array.from({ length: 7 }, (_, i) => new Date(Date.parse(week) + i * 86400000).toISOString().slice(0, 10))
    .filter((day, i) => i < 6 || byDay.has(day));
  return <span className="ec-days">
    {cells.map(day => {
      const { rings, met } = byDay.get(day) ?? {};
      return <span key={day} data-met={met || undefined}>
        <small>{new Date(day).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })}</small>
        {rings == null ? <i aria-label="No rings">–</i> : <b><RingIcon size="1em" />{rings.toLocaleString('en-US')}</b>}
      </span>;
    })}
  </span>;
}

function GoalProgress({ goal }) {
  const { progress, target, state, unit, label } = goal;
  if (state === 'indeterminate' || !Number.isFinite(progress) || target == null) return <small>Unavailable</small>;
  if (target <= 0) return <small>{unit === 'days' ? 'No school days' : 'No target'}</small>;
  const count = Math.min(target, 16);
  const text = `${progress}/${target}${unit === 'days' ? ' days' : ''}`;
  return <span className="ec-progress">
    <span role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={target}
      aria-valuenow={Math.min(target, progress)} aria-valuetext={text}>
      {Array.from({ length: count }, (_, i) => <span key={i} className="ec-track">
        <span style={{ width: Math.min(100, Math.max(0, (progress * count / target - i) * 100)) + '%' }} />
      </span>)}
    </span>
    <small>{text}</small>
  </span>;
}

export function PearlGoals({ goals, week, onSelect, children }) {
  const Tag = onSelect ? 'button' : 'div';
  const price = goals[0]?.value;
  return <section className="ec-panel ec-goals" aria-label="Pearl goals">
    <header><h3><RewardIcon type="pearls" />Pearl goals</h3>
      {price != null && goals.every(g => g.value === price) && <ExchangeValue stone="1 Pearl" value={price} />}
    </header>
    <div className="ec-goals-list">
      {goals.map(goal => <Tag key={goal.ruleId} className="ec-goal" data-goal={goal.ruleId} data-state={goal.state}
        {...(onSelect && { type: 'button', onClick: () => onSelect(goal) })}>
        <span className="ec-symbol">{goal.state === 'earned' ? <RewardIcon type="pearls" /> : <ActivityIcon activity={goal.activity} />}</span>
        <span><b>{goal.label}</b><GoalProgress goal={goal} />
          {goals.length === 1 && goal.days && <RingDays days={goal.days} week={week} />}</span>
      </Tag>)}
      {!goals.length && <small>No goals this week</small>}
    </div>
    {children}
  </section>;
}

export function GoalDetail({ goal, week }) {
  const earned = goal.state === 'earned';
  const amount = earned ? goal.awardedAmount : goal.offeredAmount;
  return <article className="ec-feature">
    <Prize stone={amount === 1 ? '1 Pearl' : <RewardAmount amount={amount} unit="Pearls" />} color="#c9d6e6" value={goal.value}>
      <RewardIcon type="pearls" size="100%" />
    </Prize>
    <div className="ec-feature__main">
      <header><h2>{goal.label}</h2><p>{earned ? 'Earned' : 'Not earned yet'}</p></header>
      <GoalProgress goal={goal} />
      {goal.days && <RingDays days={goal.days} week={week} />}
    </div>
  </article>;
}

function Medallion({ metal, amount }) {
  return <span><RewardIcon type="medallions" metal={metal} /><RewardAmount amount={amount} unit={metal} /></span>;
}

function Trophy({ trophy }) {
  return <span><RewardIcon type="trophies" /><b>{trophy.label}</b><small>{trophy.day}</small></span>;
}

export function AchievementCollection({ achievements }) {
  const { medallions, trophies, trophyUnavailable } = achievements || {};
  if (!medallions && !trophies?.length && !trophyUnavailable) return null;
  return <div className="ec-achievements">
    {medallions && <div><b>Sheet music</b>{['bronze','silver','gold'].map(metal =>
      <Medallion key={metal} metal={metal} amount={medallions[metal]} />)}</div>}
    {trophies?.length > 0 && <div><b>Trophies</b>{trophies.map((trophy, i) => <Trophy key={i} trophy={trophy} />)}</div>}
    {trophyUnavailable && <small>Some milestones are unavailable</small>}
  </div>;
}
