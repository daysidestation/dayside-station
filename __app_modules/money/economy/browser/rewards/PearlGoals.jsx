import RewardIcon from '@/lib/economy/RewardIcon.jsx';
import { ActivityIcon } from './GemGrid.jsx';
import { ExchangeValue, RewardAmount } from './WalletSummary.jsx';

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

export function PearlGoals({ goals, onSelect, children }) {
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
        <span><b>{goal.label}</b><GoalProgress goal={goal} /></span>
      </Tag>)}
      {!goals.length && <small>No goals this week</small>}
    </div>
    {children}
  </section>;
}

export function GoalDetail({ goal }) {
  const earned = goal.state === 'earned';
  const amount = earned ? goal.awardedAmount : goal.offeredAmount;
  return <section className="ec-panel ec-goals">
    <header><h3><RewardIcon type="pearls" />{goal.label}</h3><ExchangeValue stone="1 Pearl" value={goal.value} /></header>
    <GoalProgress goal={goal} />
    <p>{earned ? 'Earned' : 'Reward'} · <RewardAmount amount={amount} unit={amount === 1 ? 'Pearl' : 'Pearls'} /></p>
    {goal.unit !== 'days' && <small>Measured in {goal.unit}</small>}
  </section>;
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
