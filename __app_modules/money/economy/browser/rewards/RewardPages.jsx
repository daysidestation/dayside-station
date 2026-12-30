import { useState } from 'react';
import { IconChevronLeft, IconChevronRight, IconLayoutGrid } from '@tabler/icons-react';
import RewardIcon from './RewardIcon.jsx';
import ActivityIcon from '@/lib/icons/ActivityIcon.jsx';
import { ContestBadge, GemGrid } from './GemGrid.jsx';
import { AchievementCollection, Goal, PearlGoals } from './PearlGoals.jsx';
import { WalletSummary, WeeklySummary } from './WalletSummary.jsx';
import { contestHighlights, goalHighlights, groupByArea } from '../../portable/rewardHighlights.mjs';

const TABS = { overview: ['Overview', <IconLayoutGrid />], pearls: ['Pearls', <RewardIcon type="pearls" />],
  gems: ['Gems', <RewardIcon type="gems" color="#19dff5" />] };

export function RewardTabs({ tabs, tab, onTab }) {
  return <div className="ec-tabs" role="group" aria-label="Rewards pages">
    {tabs.map(id => <button type="button" key={id} data-tab={id} aria-pressed={tab === id} onClick={() => onTab(id)}>
      {TABS[id][1]}{TABS[id][0]}</button>)}
  </div>;
}

const AREA = { school: ['School', 'week-met'], piano: ['Piano', 'piano-practice'], fitness: ['Fitness', 'rings'], arcade: ['Arcade', 'game-variety'] };

/**
 * Every row, in a band for each area: School, Piano, Fitness. A band is as tall
 * as its lines, and more than `lines` lines turn pages instead of scrolling.
 */
function Areas({ rows, columns, lines, name, className, children }) {
  const [at, setAt] = useState(0);
  const all = groupByArea(rows).flatMap(({ area, rows: own }) =>
    Array.from({ length: Math.ceil(own.length / columns) }, (_, i) => ({ area, rows: own.slice(i * columns, (i + 1) * columns) })));
  const pages = Math.max(1, Math.ceil(all.length / lines));
  const page = Math.min(at, pages - 1);
  const shown = all.slice(page * lines, (page + 1) * lines);
  const bands = groupByArea(shown.flatMap(line => line.rows));
  if (!bands.length) return <p>No {name} this week</p>;
  return <div className="ec-areas">
    <div className="ec-bands" style={{ gridTemplateRows: bands.map(band => `minmax(0, ${Math.ceil(band.rows.length / columns)}fr)`).join(' ') }}>
      {bands.map(({ area, rows: own }) => {
        const [label, activity] = AREA[area] ?? [area[0].toUpperCase() + area.slice(1), null];
        return <section className="ec-panel ec-band" key={area} data-area={area} aria-label={`${label} ${name}`}>
          <h3><span className="ec-symbol"><ActivityIcon activity={activity} /></span>{label}</h3>
          <div className={className} style={{ '--cols': columns }}>{own.map(row => children(row, own))}</div>
        </section>;
      })}
    </div>
    {pages > 1 && <span className="ec-pager">
      <button type="button" aria-label={`Earlier ${name}`} disabled={page === 0} onClick={() => setAt(page - 1)}><IconChevronLeft /></button>
      <small>{page + 1} of {pages}</small>
      <button type="button" aria-label={`More ${name}`} disabled={page === pages - 1} onClick={() => setAt(page + 1)}><IconChevronRight /></button>
    </span>}
  </div>;
}

/** One screenful for one learner: a short overview, or one whole list. Nothing here scrolls. */
export function RewardPage({ view, tab, title, onTab, onGoal, onContest }) {
  const { goals, contests, learners, week, learnerId, achievements } = view;
  if (tab === 'pearls') return <Areas key="pearls" rows={goals} columns={3} lines={5} name="goals" className="ec-goals-list">{(goal, own) =>
    <Goal key={goal.ruleId} {...{ goal, week }} days={own.length === 1} onSelect={onGoal} />}</Areas>;
  const gems = <Areas key="gems" rows={contests} columns={7} lines={3} name="contests" className="ec-grid">{contest =>
    <ContestBadge key={contest.contestId} {...{ contest, learners }} onSelect={onContest} />}</Areas>;
  if (tab === 'gems') return gems;
  // A shared room screen has no page of anybody's goals: Silver, then every contest.
  if (!tab) return <><div className="ec-panel ec-totals"><WalletSummary view={view} /><WeeklySummary view={view} /></div>{gems}</>;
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
