import { reviewLabel } from './reviewLabel.js';
import { useState } from 'react';
import { IconCalendar, IconHourglassHigh, IconTrophy, IconUser, IconUsers } from '@tabler/icons-react';
import ActivityIcon from '@/lib/icons/ActivityIcon.jsx';
import RingIcon from '@/lib/icons/RingIcon.jsx';
import RewardIcon from './RewardIcon.jsx';
import { formatMeasure } from './formatMeasure.js';
import { ExchangeValue, RewardAmount } from './WalletSummary.jsx';

const nameOf = (learners, id) => learners.find(row => row.learnerId === id)?.name || id;
export function Avatar({ id, learners }) {
  const [failed, setFailed] = useState(false);
  const name = nameOf(learners, id);
  return failed ? <span className="ec-avatar">{name[0].toUpperCase()}</span>
    : id.startsWith('loading-') ? <span className="ec-avatar" />
    : <img className="ec-avatar" src={'/api/v1/static/img/users/' + encodeURIComponent(id)}
      alt={name} onError={() => setFailed(true)} />;
}

const captions = { leading: 'Leading', tied: 'Tied lead', won: 'Won', shared: 'Shared win',
  empty: 'Open', unavailable: 'Unavailable', unclaimed: 'Unclaimed' };
function result({ status, holderIds, contenderIds, tied }) {
  if (status === 'won') return { state: tied || holderIds.length > 1 ? 'shared' : 'won', ids: holderIds };
  if (status === 'pending') return { state: tied || contenderIds.length > 1 ? 'tied' : contenderIds.length ? 'leading' : 'empty', ids: contenderIds };
  return { state: status === 'unclaimed' ? status : 'unavailable', ids: [] };
}

export function ContestBadge({ contest, learners, onSelect }) {
  const { label, stone, color, value, activity } = contest;
  const { state, ids } = result(contest);
  const Tag = onSelect ? 'button' : 'div';
  const caption = reviewLabel[contest.review] ?? captions[state];
  return <Tag className="ec-badge" data-contest={contest.contestId} data-state={state} style={{ '--stone': color || '#8193a8' }}
    {...(onSelect ? { type: 'button', onClick: () => onSelect(contest) } : { role: 'group' })}
    aria-label={[label, caption, ...ids.map(id => nameOf(learners, id)), stone,
      value == null ? 'Value unavailable' : value + ' Gold'].filter(Boolean).join(' · ')}>
    <span className="ec-stone">
      <RewardIcon type="gems" color={color || '#8193a8'} size="100%" />
      <span className="ec-glyph"><ActivityIcon activity={activity} /></span>
      <span className="ec-slots">
        {ids.map(id => <Avatar key={id} id={id} learners={learners} />)}
        {state === 'empty' && <span className="ec-open"><IconUser size="1.2em" /></span>}
      </span>
    </span>
    <b>{label}</b>
    {(reviewLabel[contest.review] || !['leading','empty'].includes(state)) && <small className="ec-caption">{caption}</small>}
  </Tag>;
}

export function GemGrid({ contests, learners = [], onSelect, actions, title = 'Weekly contests' }) {
  const cap = contests[0]?.eligibility.maxPerUser;
  return <section className="ec-panel ec-contests" aria-label={title}>
    <header><h3><RewardIcon type="gems" color="#19dff5" />{title}</h3>
      {cap > 0 && <small>Up to {cap} {cap === 1 ? 'win' : 'wins'} each</small>}
      {actions}
    </header>
    {!contests.length ? <small>No contests this week</small> :
      <div className="ec-grid" data-density={contests.length > 9 ? "dense" : contests.length <= 6 ? "sparse" : "normal"}>
        {contests.map(contest => <ContestBadge key={contest.contestId} {...{ contest, learners, onSelect }} />)}
      </div>}
  </section>;
}

const scoring = { seconds: 'Fastest time wins', metres: 'Longest distance wins', rings: 'Most rings wins',
  'percent-vs-last-week': 'Beat your own last week by the most', 'in-a-row': 'Longest streak wins' };

function Score({ score, unit }) {
  const words = formatMeasure(score, unit);
  if (!words) return <span className="ec-score">Unavailable</span>;
  return unit === 'rings'
    ? <span className="ec-score" aria-label={words}><RingIcon size="1.2em" />{score.toLocaleString('en-US')}</span>
    : <span className="ec-score">{words}</span>;
}

// A shorter time is better, and a change from last week can be below zero: neither is a bar.
const barred = unit => !['seconds', 'percent-vs-last-week'].includes(unit);

function Standings({ contest, learners, compact }) {
  const { standings, unit } = contest;
  const best = Math.max(1, ...standings.map(row => row.value));
  const waiting = compact ? [] : learners.filter(row => !standings.some(s => s.learnerId === row.learnerId));
  return <>
    {standings.map(({ learnerId, value: score, eligible }) => <div className="ec-standing" key={learnerId}>
      {!compact && <span className="ec-place">{standings.findIndex(row => row.value === score) + 1}</span>}
      <Avatar id={learnerId} learners={learners} />
      <b>{nameOf(learners, learnerId)}{!compact && eligible === false && <small>Not eligible this week</small>}</b>
      {barred(unit) && <span className="ec-track"><span style={{ width: Math.max(0, score / best * 100) + '%' }} /></span>}
      <Score score={score} unit={unit} />
    </div>)}
    {waiting.length > 0 && <div className="ec-waiting">
      {standings.length > 0 && <h3>No score yet</h3>}
      <ul>{waiting.map(({ learnerId }) => <li key={learnerId}><Avatar id={learnerId} learners={learners} />{nameOf(learners, learnerId)}</li>)}</ul>
    </div>}
  </>;
}

/** The big stone, its name and what it is worth: the left side of every detail page. */
export function Prize({ stone, color, value, activity, children }) {
  return <div className="ec-prize" style={{ '--stone': color }}>
    <span className="ec-stone">{children ?? <>
      <RewardIcon type="gems" color={color} size="100%" />
      <span className="ec-glyph"><ActivityIcon activity={activity} /></span>
    </>}</span>
    <b>{stone}</b>
    <span className="ec-worth"><RewardIcon type="gold" size="1.3em" /><RewardAmount amount={value} unit="Gold" /></span>
  </div>;
}

export function ContestDetail({ contest, learners = [], compact = false }) {
  const { label, color, value, stone, eligibility, standings, unit, activity } = contest;
  const { cooldownWeeks, requireTwo, maxPerUser } = eligibility;
  const { state, ids } = result(contest);
  if (compact) return <section className="ec-panel ec-standings">
    <header><h3><RewardIcon type="gems" color={color || '#8193a8'} />{label}</h3><ExchangeValue {...{ stone, value }} /></header>
    <Standings {...{ contest, learners }} compact />
  </section>;
  const names = ids.map(id => nameOf(learners, id)).join(' & ');
  const status = { leading: `${names} leads`, tied: `${names} are tied`, won: `${names} won`,
    shared: `${names} won together and split the Gold`, empty: standings.length ? 'Nobody has beaten last week yet' : 'No scores yet this week. Be the first!',
    unclaimed: 'Nobody won this week', unavailable: 'Scores unavailable' }[state];
  return <article className="ec-feature" data-empty={standings.length === 0 || undefined}>
    <Prize {...{ stone: stone || 'Gem', color: color || '#8193a8', value, activity }} />
    <div className="ec-feature__main">
      <header><h2>{label}</h2><p>{status}</p></header>
      {state !== 'unavailable' && <div className="ec-board"><Standings {...{ contest, learners }} /></div>}
      <ul className="ec-rules">
        <li><IconTrophy aria-hidden="true" />{scoring[unit] || 'Highest score wins'}</li>
        {contest.status === 'pending' && <li><IconCalendar aria-hidden="true" />{['rings', 'ring-improved'].includes(activity) ? 'Ends Saturday at noon' : 'Ends Sunday'}</li>}
        {cooldownWeeks > 0 && <li><IconHourglassHigh aria-hidden="true" />{cooldownWeeks === 1 ? 'The winner sits out next week' : `The winner sits out ${cooldownWeeks} weeks`}</li>}
        {maxPerUser > 0 && <li><IconTrophy aria-hidden="true" />Up to {maxPerUser} {maxPerUser === 1 ? 'win' : 'wins'} each</li>}
        {requireTwo && <li><IconUsers aria-hidden="true" />Needs two players</li>}
      </ul>
    </div>
  </article>;
}
