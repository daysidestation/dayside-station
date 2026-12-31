import { useEffect, useState } from 'react';
import getLogger from '@/lib/logging/Logger.js';
import { loadingView, rememberShape } from './loadingView.js';
import { IconArrowLeft, IconHistory, IconX } from '@tabler/icons-react';
import RewardIcon from './RewardIcon.jsx';
import { DaysideAPI } from '@/lib/api.mjs';
import { useRewardIdentity, useRewards } from './useRewards.js';
import { Avatar, ContestDetail, GemGrid } from './GemGrid.jsx';
import { RewardPage, RewardTabs } from './RewardPages.jsx';
import { GoalDetail, PearlGoals, AchievementCollection, metalsOf } from './PearlGoals.jsx';
import { WalletSummary, WeeklySummary, RewardAmount, OnTheWay, SettlementPreview, TransactionHistory, TransactionDetail, some } from './WalletSummary.jsx';

function ResultReviews({ context, view }) {
  const identity = useRewardIdentity();
  if (identity?.[0] !== 'account') return null;
  const self = view.actions.includes('earnings.history') ? view.learnerId : null;
  return <ReviewList key={JSON.stringify([identity, context, view.week, self])}
    context={context} learners={view.learners} self={self} />;
}

function ReviewList({ context, learners, self }) {
  const [reviews, setReviews] = useState([]);
  const [readOnly, setReadOnly] = useState(false);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    DaysideAPI('api/v1/economy/reviews?context=' + encodeURIComponent(context), {}, 'GET', { signal })
      .then(({ reviews, readOnly }) => {
        if (signal.aborted) return;
        setReadOnly(readOnly === true);
        setReviews(reviews.filter(row => row.learner !== self));
      }).catch(error => {
        if (!signal.aborted && ![401, 403].includes(error.status)) setMessage('Reviews unavailable');
      });
    return () => controller.abort();
  }, [context, revision, self]);

  const decide = async (id, action) => {
    setBusy(true);
    setMessage('');
    try {
      await DaysideAPI('api/v1/economy/reviews/' + encodeURIComponent(id), { context, action }, 'POST');
      setReviews(rows => rows.filter(row => row.id !== id));
    } catch (error) {
      if (error.status === 403) {
        setReadOnly(true);
        setMessage('You can only view these results.');
        return;
      }
      setReviews([]);
      setMessage(error.status === 409 || error.body?.code === 'STALE_PREVIEW'
        ? 'That result changed. Check the latest scores.' : 'Could not confirm your decision.');
      setRevision(n => n + 1);
    } finally {
      setBusy(false);
    }
  };

  if (!message && !reviews.length) return null;
  return <section className="ec-panel ec-reviews" aria-label="Results to review">
    {message && <small role="status">{message}</small>}
    {reviews.map(({ id, learner, activity, score, unit }) => <div className="ec-totals" key={id}>
      <Avatar id={learner} learners={learners} />
      <b>{learners.find(row => row.learnerId === learner)?.name || learner} · {activity} · {score} {unit}</b>
      {!readOnly && <nav>
        <button type="button" disabled={busy} onClick={() => decide(id, 'vouch')}>Vouch</button>
        <button type="button" disabled={busy} onClick={() => decide(id, 'challenge')}>Ask a parent</button>
      </nav>}
    </div>)}
  </section>;
}

function ConnectedCollection({ options, ...props }) {
  const period = props.period ?? options.period ?? 'current';
  const { view, loading, refresh, error } = useRewards({ ...options, period });
  if (!view && !loading) return <div role="status">Rewards unavailable
    {props.interaction !== 'display' && <button type="button" onClick={refresh}>Retry</button>}
  </div>;
  return <RewardCollection context={options.context} {...props} view={view} period={period} error={error}
    loading={loading} learner={options.learnerId ? { id: options.learnerId } : null} />;
}

/** Without a `view`, `loading` draws the same panels masked, for `learner` ({id, name}) or the household. */
export function RewardCollection({ options, view, loading, learner, ...props }) {
  if (options) return <ConnectedCollection options={options} {...props} />;
  if (!view && loading) return <Collection {...props} loading error={null} detail={null}
    view={loadingView({ context: props.context, learnerId: learner?.id ?? null, name: learner?.name })} />;
  if (!view || view.mode === 'off') return <p role="status">Rewards unavailable</p>;
  return <Collection view={view} {...props} />;
}

// The host owns the selected detail, period, navigation and focus. The
// collection only emits requests and resolves IDs against the current view.
function Collection({ view, context, period = 'current', sections, layout = 'overview', interaction = 'touch',
  onPeriodChange, onClose, onIdentify, identifiedLearnerId, ledger, detail, onDetailChange, onBack, error, loading = false }) {
  useEffect(() => { if (!loading) rememberShape(context, view); }, [loading, context, view]);
  const { learnerId, learners, week, contests, goals, achievements } = view;
  const display = interaction === 'display';
  const [chosen, setTab] = useState('overview');
  // One learner's whole week on one screen, a page for each kind of reward.
  const room = view.actions?.includes('room.view');
  const showProgress = !room || (view.areaProgress === true && goals.length > 0);
  const tabs = layout === 'paged' && learnerId && showProgress ? ['overview', 'pearls', 'gems'] : null;
  const tab = tabs ? chosen : null;
  const place = !display && detail ? Object.entries(detail).map(([kind, id]) => kind === 'transaction' ? kind : `${kind}:${id}`)[0] : tab ?? 'overview';
  useEffect(() => {
    if (display) return undefined;
    const openedAt = Date.now();
    const about = { context: context ?? 'all', learnerId: learnerId ?? null, page: place };
    getLogger().info('economy.rewards.page-opened', about);
    return () => getLogger().info('economy.rewards.page-closed', { ...about, openMs: Date.now() - openedAt });
  }, [display, context, learnerId, place]);
  const person = learners.find(row => row.learnerId === learnerId);
  const show = section => sections ? sections.includes(section) : layout !== 'competition' || section === 'contests';
  const wallet = person && show('wallet');
  const weekly = person && show('weekly');
  const wallets = !person && show('wallet') ? learners.filter(row => 'available' in row) : [];
  const personal = person && showProgress && show('goals');
  const competition = show('contests');
  const awards = person && !room && show('achievements') && metalsOf(achievements).length > 0 && <AchievementCollection achievements={achievements} />;
  const privateAccess = !room && person && identifiedLearnerId === learnerId;
  const history = privateAccess && ledger?.userId === learnerId && Array.isArray(ledger.history);
  const financial = { learnerId, identifiedLearnerId, ledger };
  const open = !display && !loading && onDetailChange;
  const page = !display && detail;
  const contest = competition && contests.find(c => c.contestId === page?.contest);
  const goal = personal && goals.find(g => g.ruleId === page?.goal);
  const rings = context === 'fitness' && contests.find(c => c.activity === 'rings');
  const area = context && context !== 'all' ? context[0].toUpperCase() + context.slice(1) : '';
  const title = area && area !== 'School' ? area + ' contests' : 'Weekly contests';
  const weekLabel = week && new Date(week).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const gold = view.wallet?.gold ?? (history ? ledger.balances?.gold : null);
  const totals = [['spent', view.period?.spent], ['pending', view.period?.pending]].filter(([, amount]) => some(amount));
  const canOpen = wallet && !display && !loading && (privateAccess ? open : onIdentify);
  return <div className="economy-collection" data-layout={layout} data-interaction={interaction} data-loading={loading || undefined}>
    {loading && <p role="status" className="ec-loading">Loading rewards…</p>}
    {error && <small role="status">Rewards may be out of date</small>}
    {page ? <div className="ec-detail">
      {contest ? <ContestDetail {...{ contest, learners }} />
        : goal ? <GoalDetail goal={goal} week={week} />
        : wallet && privateAccess && page.wallet ? <section className="ec-panel">
          <h3><RewardIcon type="gold" /> {some(gold) ? <RewardAmount amount={gold} unit="Gold" /> : 'Gold'}</h3>
          {totals.length > 0 && <p>{totals.map(([label, amount], i) => <span key={label}>{i > 0 && ' · '}<RewardAmount amount={amount} unit="Silver" /> {label}</span>)}</p>}
          <SettlementPreview settlement={view.settlement} />
          {history && <TransactionHistory {...financial} onSelect={open && (transaction => open({ transaction }))} />}
        </section>
        : wallet && history && page.transaction != null ? <TransactionDetail {...financial} transaction={page.transaction} />
        : <p role="status">Details unavailable</p>}
    </div> : <>
      {(layout !== 'inline' || canOpen || onPeriodChange) && <header className="ec-heading">
        {person && <Avatar key={learnerId} id={learnerId} learners={learners} />}
        <div>
          <h2>{person ? (person.name || learnerId) + '’s ' + (area === 'Fitness' ? 'fitness ' : '') + 'rewards' : 'Rewards'}</h2>
          {weekLabel && <small aria-hidden={loading || undefined}>Week of {weekLabel}</small>}
        </div>
        {tabs && !display && <RewardTabs {...{ tabs, tab }} onTab={setTab} />}
        {!display && <nav>
          {onPeriodChange && ['previous','current'].map(value => <button type="button" data-period={value} key={value}
            aria-pressed={period === value} onClick={() => onPeriodChange(value)}>{value === 'current' ? 'This week' : 'Previous'}</button>)}
          {canOpen && <button type="button" data-wallet={learnerId} onClick={() => privateAccess ? open({ wallet: true }) : onIdentify(learnerId)}>
            <IconHistory />{history || !privateAccess ? 'Coin history' : 'Wallet details'}</button>}
        </nav>}
      </header>}
      {!display && !room && !loading && !error && period === 'current' && view.actions?.length > 0 &&
        <ResultReviews context={!context || context === 'all' ? 'earnings' : context} view={view} />}
      {layout === 'paged' && learnerId ? <div className="ec-page" data-tab={tab ?? 'room'} aria-hidden={loading || undefined}>
        <RewardPage {...{ view, tab, title }} onTab={setTab} onGoal={open && (g => open({ goal: g.ruleId }))}
          onContest={open && (c => open({ contest: c.contestId }))} />
      </div> : <div className="ec-body" aria-hidden={loading || undefined}>
        {(wallet || weekly || personal || awards || wallets.length > 0 || (rings && competition && rings.standings.length > 0)) && <div className="ec-personal">
          {(wallet || weekly) && <div className="ec-panel ec-totals">
            {wallet && <WalletSummary view={view} />}{weekly && <WeeklySummary view={view} />}
          </div>}
          {wallets.length > 0 && <div className="ec-panel ec-wallets">
            {wallets.map(row => <div key={row.learnerId} className="ec-standing">
              <Avatar id={row.learnerId} learners={learners} /><b>{row.name || row.learnerId}<OnTheWay silver={row.onTheWay} unit="" /></b>
              {some(row.available) && <span className="ec-score" aria-label={`${row.available ?? 'Unavailable'} Silver`}><RewardIcon type="silver" size="1.5em" />{row.available?.toLocaleString('en-US') ?? '–'}</span>}
            </div>)}
          </div>}
          {personal ? <PearlGoals goals={goals} week={week} onSelect={open && (g => open({ goal: g.ruleId }))}>{awards}</PearlGoals> : awards}
          {rings && competition && rings.standings.length > 0 && <ContestDetail compact contest={rings} learners={learners} />}
        </div>}
        {competition && <GemGrid {...{ contests, learners, title }} onSelect={open && (c => open({ contest: c.contestId }))} />}
      </div>}
    </>}
    {/* The way out sits bottom right, where a short person can reach it on a tall screen. */}
    {!display && ((page && onBack) || onClose) && <footer className="ec-exits">
      {page && onBack && <button type="button" data-back onClick={onBack}><IconArrowLeft /> Back</button>}
      {onClose && <button type="button" className="ec-close" onClick={onClose} aria-label="Close rewards"><IconX /></button>}
    </footer>}
  </div>;
}
