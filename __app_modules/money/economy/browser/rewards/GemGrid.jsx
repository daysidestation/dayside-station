import { useState } from 'react';
import { IconAlien, IconBallTennis, IconBike, IconBook, IconBooks, IconCards, IconChessKnight, IconCircles,
  IconDeviceGamepad2, IconGridDots, IconLanguage, IconMedal, IconMusic, IconPiano, IconSchool, IconSend,
  IconStar, IconTrendingUp, IconUser } from '@tabler/icons-react';
import RewardIcon from '@/lib/economy/RewardIcon.jsx';
import { formatMeasure } from '@/lib/economy/formatMeasure.js';
import { ExchangeValue } from './WalletSummary.jsx';

const icons = {
  rings: IconCircles, 'ring-improved': IconTrendingUp, race: IconBike, 'glider-score': IconSend,
  'invaders-score': IconAlien, 'reflex-streak': IconBallTennis, 'chess-level': IconChessKnight,
  'checkers-level': IconGridDots, 'piano-practice': IconPiano, 'piano-whole-piece': IconMusic,
  'card-goal': IconCards, 'story-read': IconBook, 'game-variety': IconDeviceGamepad2,
  'book-finished': IconBooks, 'cards-mastered': IconLanguage, 'debrief-week': IconStar,
  'week-met': IconSchool, 'section-week': IconSchool, 'piano-certifications': IconMedal,
};
export function ActivityIcon({ activity }) {
  if (activity === 'tiles-2048-score') return <b className="ec-tiles">2048</b>;
  if (activity === 'connect-four-level') return <b>4</b>;
  const Icon = icons[activity] ?? (activity?.startsWith('medallions-') ? IconMedal : IconDeviceGamepad2);
  return <Icon size="1em" aria-hidden="true" />;
}

const nameOf = (learners, id) => learners.find(row => row.learnerId === id)?.name || id;
export function Avatar({ id, learners }) {
  const [failed, setFailed] = useState(false);
  const name = nameOf(learners, id);
  return failed ? <span className="ec-avatar">{name[0].toUpperCase()}</span>
    : <img className="ec-avatar" src={'/api/v1/static/img/users/' + encodeURIComponent(id)}
      alt={name} onError={() => setFailed(true)} />;
}

const captions = { leading: 'Leading', tied: 'Tied lead', won: 'Won', shared: 'Shared win',
  empty: 'Open', unavailable: 'Unavailable', unclaimed: 'Unclaimed' };
function result({ status, holderIds, contenderIds }) {
  if (status === 'won') return { state: holderIds.length > 1 ? 'shared' : 'won', ids: holderIds };
  if (status === 'pending') return { state: contenderIds.length > 1 ? 'tied' : contenderIds.length ? 'leading' : 'empty', ids: contenderIds };
  return { state: status === 'unclaimed' ? status : 'unavailable', ids: [] };
}

function ContestBadge({ contest, learners, onSelect }) {
  const { label, stone, color, value, activity } = contest;
  const { state, ids } = result(contest);
  const Tag = onSelect ? 'button' : 'div';
  const caption = captions[state];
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
    <ExchangeValue stone={stone} value={value} />
    {!['leading','empty'].includes(state) && <small className="ec-caption">{caption}</small>}
  </Tag>;
}

export function GemGrid({ contests, learners = [], onSelect, title = 'Weekly contests' }) {
  const cap = contests[0]?.eligibility.maxPerUser;
  return <section className="ec-panel ec-contests" aria-label={title}>
    <header><h3><RewardIcon type="gems" color="#19dff5" />{title}</h3>
      {cap > 0 && <small>Up to {cap} {cap === 1 ? 'win' : 'wins'} each</small>}
    </header>
    {!contests.length ? <small>No contests this week</small> :
      <div className="ec-grid" data-density={contests.length > 9 ? "dense" : contests.length <= 6 ? "sparse" : "normal"}>
        {contests.map(contest => <ContestBadge key={contest.contestId} {...{ contest, learners, onSelect }} />)}
      </div>}
  </section>;
}

const scoring = { seconds: 'Fastest time', metres: 'Longest distance', rings: 'Most rings',
  'rings-vs-usual': 'Biggest increase over usual', 'in-a-row': 'Longest streak' };

export function ContestDetail({ contest, learners = [], compact = false }) {
  const { label, color, value, stone, eligibility, standings, unit } = contest;
  const { cooldownWeeks, requireTwo, maxPerUser } = eligibility;
  const { state, ids } = result(contest);
  const best = Math.max(1, ...standings.map(row => row.value));
  return <section className="ec-panel ec-standings">
    <header><h3><RewardIcon type="gems" color={color || '#8193a8'} />{label}</h3><ExchangeValue {...{ stone, value }} /></header>
    {!compact && <>
      <p>{captions[state]}{ids.length > 0 && ' · ' + ids.map(id => nameOf(learners, id)).join(' & ')}
        {state === 'shared' && ' · One Gem, proceeds split equally'}</p>
      <small>{scoring[unit] || 'Highest score'} · {cooldownWeeks ? `${cooldownWeeks} week cooldown` : 'No cooldown'}
        {maxPerUser ? ` · Up to ${maxPerUser} wins each` : ' · Unlimited wins'}
        {requireTwo && ' · Needs two eligible players'}</small>
    </>}
    {!standings.length && <small>{state === 'unavailable' ? 'Scores unavailable' : 'No scores yet'}</small>}
    {standings.map(({ learnerId, value: score, eligible }) => <div className="ec-standing" key={learnerId}>
      <Avatar id={learnerId} learners={learners} />
      <b>{nameOf(learners, learnerId)}</b>
      {unit === 'rings' && <span className="ec-track"><span style={{ width: (score / best * 100) + '%' }} /></span>}
      <span>{formatMeasure(score, unit) ?? 'Unavailable'}</span>
      {!compact && eligible != null && <small>{eligible ? 'Eligible' : 'Ineligible'}</small>}
    </div>)}
  </section>;
}
