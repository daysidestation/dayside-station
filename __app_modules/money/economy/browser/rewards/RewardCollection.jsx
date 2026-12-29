import { useLayoutEffect, useRef, useState } from 'react';
import { IconArrowLeft, IconHistory, IconX } from '@tabler/icons-react';
import RewardIcon from '@/lib/economy/RewardIcon.jsx';
import { useRewards } from './useRewards.js';
import { Avatar, ContestDetail, GemGrid } from './GemGrid.jsx';
import { GoalDetail, PearlGoals, AchievementCollection } from './PearlGoals.jsx';
import { WalletSummary, WeeklySummary, RewardAmount, SettlementPreview, TransactionHistory, TransactionDetail } from './WalletSummary.jsx';

function ConnectedCollection({ options, ...props }) {
  const [selected, setSelected] = useState('current');
  const period = props.period ?? options.period ?? selected;
  const { view, loading, refresh } = useRewards({ ...options, period });
  if (!view) return <div role="status">{loading ? 'Loading rewards…' : 'Rewards unavailable'}
    {!loading && props.interaction !== 'display' && <button type="button" onClick={refresh}>Retry</button>}
  </div>;
  return <RewardCollection context={options.context} {...props} view={view} period={period}
    onPeriodChange={props.onPeriodChange ?? (props.period || options.period ? undefined : setSelected)} />;
}

export function RewardCollection({ options, view, ...props }) {
  if (options) return <ConnectedCollection options={options} {...props} />;
  if (!view || view.mode === 'off') return <p role="status">Rewards unavailable</p>;
  return <Collection key={JSON.stringify([view.week, view.learnerId, view.actions, props.identifiedLearnerId,
    props.interaction, props.context, props.sections, props.layout])} view={view} {...props} />;
}

// Hosts send normalized keys. Use actual button positions so directional
// focus follows the grid after responsive column changes.
function navigate(root, key, back) {
  if (key === 'Escape') return back();
  const buttons = [...root.querySelectorAll('button:not(:disabled)')];
  const current = document.activeElement;
  if (key === 'Enter') {
    if (!buttons.includes(current)) return false;
    current.click();
    return true;
  }
  if (!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(key) || !buttons.length) return false;
  const vertical = ['ArrowUp','ArrowDown'].includes(key);
  const sign = ['ArrowUp','ArrowLeft'].includes(key) ? -1 : 1;
  if (!buttons.includes(current)) {
    buttons[0].focus();
    return true;
  }
  const origin = current.getBoundingClientRect();
  let best, distance = Infinity;
  for (const button of buttons) {
    const rect = button.getBoundingClientRect();
    const dx = rect.left + rect.width / 2 - origin.left - origin.width / 2;
    const dy = rect.top + rect.height / 2 - origin.top - origin.height / 2;
    const along = sign * (vertical ? dy : dx);
    const score = along + Math.abs(vertical ? dx : dy) * 2;
    if (along > 1 && score < distance) { best = button; distance = score; }
  }
  // A host may supply input before the first paint.
  const next = origin.width ? best : buttons[buttons.indexOf(current) + sign];
  next?.focus();
  return Boolean(next);
}

function Collection({ view, context, period = 'current', sections, layout = 'overview', interaction = 'touch',
  onPeriodChange, onClose, onIdentify, identifiedLearnerId, ledger, keyRef }) {
  const { learnerId, learners, week, contests, goals, achievements } = view;
  const display = interaction === 'display';
  const room = view.actions?.includes('room.view');
  const person = learners.find(row => row.learnerId === learnerId);
  const show = section => sections ? sections.includes(section) : layout !== 'competition' || section === 'contests';
  const wallet = person && show('wallet');
  const weekly = person && show('weekly');
  const personal = person && !room && show('goals');
  const competition = show('contests');
  const awards = person && !room && show('achievements') && achievements
    && (achievements.medallions || achievements.trophies?.length > 0 || achievements.trophyUnavailable) && <AchievementCollection achievements={achievements} />;
  const privateAccess = !room && person && identifiedLearnerId === learnerId;
  const history = privateAccess && ledger?.userId === learnerId && Array.isArray(ledger.history);
  const financial = { learnerId, identifiedLearnerId, ledger };
  const [page, setPage] = useState(null);
  const restore = useRef(null);
  const root = useRef(null);
  const previous = useRef([]);
  const open = next => {
    previous.current.push([...root.current.querySelectorAll('button')].indexOf(document.activeElement));
    setPage(next);
  };
  const back = () => {
    if (page) {
      restore.current = previous.current.pop();
      setPage(page.transaction != null ? { wallet: true } : null);
    } else onClose?.();
    return Boolean(page || onClose);
  };
  useLayoutEffect(() => {
    if (!page && restore.current == null) return;
    const buttons = root.current.querySelectorAll('button');
    (buttons[restore.current] || buttons[0])?.focus();
    restore.current = null;
  }, [page]);
  useLayoutEffect(() => {
    if (display || !keyRef) return;
    keyRef.current = key => navigate(root.current, key, back);
    return () => { keyRef.current = null; };
  });
  const contest = contests.find(c => c.contestId === page?.contest);
  const goal = goals.find(g => g.ruleId === page?.goal);
  const rings = context === 'fitness' && contests.find(c => c.activity === 'rings');
  const area = context && context !== 'all' ? context[0].toUpperCase() + context.slice(1) : '';
  const title = area && area !== 'School' ? area + ' contests' : 'Weekly contests';
  const weekLabel = week && new Date(week).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const canOpen = wallet && !display && (privateAccess || onIdentify);
  return <div className="economy-collection" data-layout={layout} data-interaction={interaction} ref={root}
    onClickCapture={event => event.target.closest('button')?.focus()}
    onKeyDown={event => {
      if (!display && !event.defaultPrevented && navigate(root.current, event.key, back)) {
        event.preventDefault();
        event.stopPropagation();
      }
    }}>
    {view.freshness?.fresh === false && <small role="status">Rewards may be out of date</small>}
    {page ? <div className="ec-detail">
      <button type="button" onClick={back}><IconArrowLeft /> Back</button>
      {contest ? <ContestDetail {...{ contest, learners }} />
        : goal ? <GoalDetail goal={goal} />
        : privateAccess && page.wallet ? <section className="ec-panel">
          <h3><RewardIcon type="gold" /> <RewardAmount amount={view.wallet.gold ?? (history ? ledger.balances?.gold : null)} unit="Gold" /></h3>
          <p><RewardAmount amount={view.period.spent} unit="Silver" /> spent · <RewardAmount amount={view.period.pending} unit="Silver" /> pending</p>
          <SettlementPreview settlement={view.settlement} />
          {history && <TransactionHistory {...financial} onSelect={transaction => open({ transaction })} />}
        </section>
        : history && page.transaction != null ? <TransactionDetail {...financial} transaction={page.transaction} />
        : <p role="status">Details unavailable</p>}
    </div> : <>
      {(layout !== 'inline' || canOpen || onPeriodChange || onClose) && <header className="ec-heading">
        {person && <Avatar key={learnerId} id={learnerId} learners={learners} />}
        <div>
          <h2>{person ? (person.name || learnerId) + '’s ' + (area === 'Fitness' ? 'fitness ' : '') + 'rewards' : 'Rewards'}</h2>
          {weekLabel && <small>Week of {weekLabel}</small>}
        </div>
        {!display && <nav>
          {onPeriodChange && ['previous','current'].map(value => <button type="button" key={value}
            aria-pressed={period === value} onClick={() => onPeriodChange(value)}>{value === 'current' ? 'This week' : 'Previous'}</button>)}
          {canOpen && <button type="button" onClick={() => privateAccess ? open({ wallet: true }) : onIdentify(learnerId)}>
            <IconHistory />{history || !privateAccess ? 'Coin history' : 'Wallet details'}</button>}
          {onClose && <button type="button" onClick={onClose} aria-label="Close rewards"><IconX /></button>}
        </nav>}
      </header>}
      <div className="ec-body">
        {(wallet || weekly || personal || awards || (!person && show('wallet'))) && <div className="ec-personal">
          {(wallet || weekly) && <div className="ec-panel ec-totals">
            {wallet && <WalletSummary view={view} />}{weekly && <WeeklySummary view={view} />}
          </div>}
          {!person && show('wallet') && learners.filter(row => 'available' in row).map(row =>
            <div key={row.learnerId} className="ec-panel ec-standing">
              <Avatar id={row.learnerId} learners={learners} /><b>{row.name || row.learnerId}</b>
              <RewardAmount amount={row.available} unit="Silver" />
            </div>)}
          {personal ? <PearlGoals goals={goals} onSelect={display ? null : g => open({ goal: g.ruleId })}>{awards}</PearlGoals> : awards}
          {rings && competition && rings.standings.length > 0 && <ContestDetail compact contest={rings} learners={learners} />}
        </div>}
        {competition && <GemGrid {...{ contests, learners, title }} onSelect={display ? null : c => open({ contest: c.contestId })} />}
      </div>
    </>}
  </div>;
}
