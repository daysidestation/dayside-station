import { useState } from 'react';
import { IconChevronLeft, IconChevronRight, IconLayoutGrid } from '@tabler/icons-react';
import RewardIcon from './RewardIcon.jsx';
import { GemGrid } from './GemGrid.jsx';
import { AchievementCollection, PearlGoals } from './PearlGoals.jsx';
import { WalletSummary, WeeklySummary } from './WalletSummary.jsx';
import { contestHighlights, goalHighlights } from '../../portable/rewardHighlights.mjs';

const TABS = { overview: ['Overview', <IconLayoutGrid />], pearls: ['Pearls', <RewardIcon type="pearls" />],
  gems: ['Gems', <RewardIcon type="gems" color="#19dff5" />] };

export function RewardTabs({ tabs, tab, onTab }) {
  return <div className="ec-tabs" role="group" aria-label="Rewards pages">
    {tabs.map(id => <button type="button" key={id} data-tab={id} aria-pressed={tab === id} onClick={() => onTab(id)}>
      {TABS[id][1]}{TABS[id][0]}</button>)}
  </div>;
}

/** At most `size` rows at a time, so a long list turns pages instead of scrolling. */
function Paged({ rows, size, name, children }) {
  const [at, setAt] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const page = Math.min(at, pages - 1);
  return children(rows.slice(page * size, (page + 1) * size), pages > 1 && <span className="ec-pager">
    <button type="button" aria-label={`Earlier ${name}`} disabled={page === 0} onClick={() => setAt(page - 1)}><IconChevronLeft /></button>
    <small>{page + 1} of {pages}</small>
    <button type="button" aria-label={`More ${name}`} disabled={page === pages - 1} onClick={() => setAt(page + 1)}><IconChevronRight /></button>
  </span>);
}

/** One screenful for one learner: a short overview, or one whole list. Nothing here scrolls. */
export function RewardPage({ view, tab, title, onTab, onGoal, onContest }) {
  const { goals, contests, learners, week, learnerId, achievements } = view;
  if (tab === 'pearls') return <Paged rows={goals} size={12} name="goals">{(shown, pager) =>
    <PearlGoals goals={shown} week={week} onSelect={onGoal} actions={pager} />}</Paged>;
  if (tab === 'gems') return <Paged rows={contests} size={15} name="contests">{(shown, pager) =>
    <GemGrid {...{ learners, title }} contests={shown} onSelect={onContest} actions={pager} />}</Paged>;
  const all = (id, count) => <button type="button" className="ec-all" onClick={() => onTab?.(id)}
    aria-label={`See all ${count} ${id === 'pearls' ? 'goals' : 'contests'}`}>See all {count}<IconChevronRight /></button>;
  return <>
    <div className="ec-panel ec-totals">
      <WalletSummary view={view} />
      <AchievementCollection achievements={achievements} />
      <WeeklySummary view={view} />
    </div>
    <div className="ec-pair">
      <PearlGoals goals={goalHighlights(goals, 4)} week={week} onSelect={onGoal} actions={all('pearls', goals.length)} />
      <GemGrid {...{ learners, title }} contests={contestHighlights(contests, learnerId, 6)} onSelect={onContest} actions={all('gems', contests.length)} />
    </div>
  </>;
}
